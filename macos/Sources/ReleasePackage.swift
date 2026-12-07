import Foundation
import CryptoKit
import CoreServices

struct UpdateError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

struct MacRelease {
    enum Format: String { case installer = "pkg", portable = "zip" }
    let format: Format
    var asset: String { "Prompt-Manager-macOS-universal." + format.rawValue }
    private static let repo = "bighungryfish/Prompt-Manager"
    static let manifest = URL(string: "https://raw.githubusercontent.com/\(repo)/HEAD/updates/stable.json")!
    let tag: String
    let version: [Int]
    var api: URL { URL(string: "https://api.github.com/repos/\(Self.repo)/releases/tags/\(tag)")! }
    var package: URL { URL(string: "https://github.com/\(Self.repo)/releases/download/\(tag)/\(asset)")! }

    private static func components(_ value: String) throws -> [Int] {
        let parts = value.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { throw UpdateError("版本号无效。") }
        return try parts.map { part in
            guard !part.isEmpty, part.utf8.allSatisfy({ (48...57).contains($0) }),
                  part == "0" || part.first != "0", let n = Int(part) else {
                throw UpdateError("版本号无效。")
            }
            return n
        }
    }

    init(tag: String, format: Format) throws {
        guard tag.utf8.count <= 64, tag.first == "v" else { throw UpdateError("版本标签无效。") }
        self.tag = tag
        self.format = format
        version = try Self.components(String(tag.dropFirst()))
    }

    func requireNewer(than installed: String) throws {
        guard try Self.components(installed).lexicographicallyPrecedes(version) else {
            throw UpdateError("请选择高于当前安装版本的更新。")
        }
    }

    private struct Metadata: Decodable {
        struct Asset: Decodable { let name: String; let digest: String? }
        let tag_name: String
        let assets: [Asset]
        let draft: Bool?
        let prerelease: Bool?
    }

    private func digest(in data: Data) throws -> String? {
        let metadata = try JSONDecoder().decode(Metadata.self, from: data)
        let matches = metadata.assets.filter { $0.name == asset }
        guard metadata.tag_name == tag, metadata.draft != true, metadata.prerelease != true,
              matches.count == 1 else { throw UpdateError("官方版本与安装包信息不匹配。") }
        guard let digest = matches[0].digest else { return nil }
        let hex = digest.dropFirst(7)
        guard digest.hasPrefix("sha256:"), hex.utf8.count == 64,
              hex.utf8.allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) })
        else { throw UpdateError("官方安装包的 SHA-256 格式无效。") }
        return hex.lowercased()
    }

    func expectedDigest(fetch: (URL) async throws -> Data) async throws -> String {
        // Fall back only when the API is unavailable or lacks the digest. A
        // contradictory release or a malformed digest is a verification error.
        if let data = try? await fetch(api), let hex = try digest(in: data) { return hex }
        guard let hex = try await digest(in: fetch(Self.manifest)) else {
            throw UpdateError("官方来源尚未提供该安装包的 SHA-256。")
        }
        return hex
    }
}

// Only the pinned artifact GET may redirect, and only to GitHub's release CDN.
final class ReleaseRedirects: NSObject, URLSessionTaskDelegate {
    let artifact: URL
    init(artifact: URL) { self.artifact = artifact }

    func permits(original: URL?, destination: URL?) -> Bool {
        guard original == artifact, let url = destination, url.scheme == "https",
              url.user == nil, url.password == nil, url.port == nil else { return false }
        return ["release-assets.githubusercontent.com", "objects.githubusercontent.com"].contains(url.host ?? "")
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(permits(original: task.originalRequest?.url, destination: request.url) ? request : nil)
    }
}

struct PreparedPackage {
    let release: MacRelease
    let file: URL
    let digest: String

    func discard() { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }

    static func ensureQuarantine(at file: URL, from origin: URL) throws {
        var url = URL(fileURLWithPath: file.path)
        if try url.resourceValues(forKeys: [.quarantinePropertiesKey]).quarantineProperties?.isEmpty == false { return }
        var values = URLResourceValues()
        values.quarantineProperties = [kLSQuarantineTypeKey as String: kLSQuarantineTypeWebDownload as String,
                                       kLSQuarantineDataURLKey as String: origin]
        try url.setResourceValues(values)
        guard try URL(fileURLWithPath: file.path).resourceValues(forKeys: [.quarantinePropertiesKey])
            .quarantineProperties?.isEmpty == false else { throw UpdateError("无法设置系统隔离标记。") }
    }

    func verify() throws {
        let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
        guard attributes[.type] as? FileAttributeType == .typeRegular,
              let quarantine = try URL(fileURLWithPath: file.path)
                .resourceValues(forKeys: [.quarantinePropertiesKey]).quarantineProperties,
              !quarantine.isEmpty else { throw UpdateError("无法确认安装包的系统隔离属性。") }
        let input = try FileHandle(forReadingFrom: file)
        defer { try? input.close() }
        var hash = SHA256()
        while let bytes = try input.read(upToCount: 1024 * 1024), !bytes.isEmpty { hash.update(data: bytes) }
        let actual = hash.finalize().map { String(format: "%02x", $0) }.joined()
        guard actual == digest else { throw UpdateError("安装包 SHA-256 校验失败。") }
    }

    static func stage(release: MacRelease, download: URL, digest: String, in parent: URL) throws -> Self {
        let fm = FileManager.default
        let directory = parent.appendingPathComponent("PromptManager-update-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        do {
            let partial = directory.appendingPathComponent("download.partial")
            try fm.moveItem(at: download, to: partial)
            // Preserve existing quarantine flags. Add quarantine explicitly if
            // URLSession's temporary download did not inherit it from the OS.
            try ensureQuarantine(at: partial, from: release.package)
            try Self(release: release, file: partial, digest: digest).verify()
            let final = directory.appendingPathComponent(release.asset)
            try fm.moveItem(at: partial, to: final)
            return Self(release: release, file: final, digest: digest)
        } catch {
            try? fm.removeItem(at: directory)
            throw error
        }
    }

    static func download(_ release: MacRelease) async throws -> Self {
        let session = URLSession(configuration: .ephemeral)
        defer { session.finishTasksAndInvalidate() }
        let redirects = ReleaseRedirects(artifact: release.package)
        func check(_ response: URLResponse) throws {
            guard (response as? HTTPURLResponse)?.statusCode == 200 else {
                throw UpdateError("官方更新服务暂时不可用。")
            }
        }
        let expected = try await release.expectedDigest { url in
            let (data, response) = try await session.data(for: URLRequest(url: url), delegate: redirects)
            try check(response)
            return data
        }
        let (file, response) = try await session.download(for: URLRequest(url: release.package), delegate: redirects)
        defer { try? FileManager.default.removeItem(at: file) }
        try check(response)
        return try stage(release: release, download: file, digest: expected, in: FileManager.default.temporaryDirectory)
    }
}
