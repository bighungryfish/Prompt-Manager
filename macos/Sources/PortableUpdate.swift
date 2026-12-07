import Foundation
import Darwin

// The release ZIP contains one directory's worth of files. Exchange that
// directory with a staged sibling so even a crash cannot split the app/MCP pair.
struct PortableInstallation {
    let app: URL
    let workspace: URL
    var root: URL { app.deletingLastPathComponent() }
    private var parent: URL { root.deletingLastPathComponent() }
    private var fm: FileManager { .default }

    private func names(_ directory: URL) throws -> Set<String> {
        Set(try fm.contentsOfDirectory(atPath: directory.path))
    }

    private func isPlain(_ url: URL, _ type: FileAttributeType) -> Bool {
        (try? fm.attributesOfItem(atPath: url.path)[.type] as? FileAttributeType) == type
    }

    func validateLocation(_ release: MacRelease) throws {
        let home = fm.homeDirectoryForCurrentUser.standardizedFileURL
        let special: [FileManager.SearchPathDirectory] = [.desktopDirectory, .downloadsDirectory, .documentDirectory,
            .libraryDirectory, .applicationDirectory, .musicDirectory, .moviesDirectory, .picturesDirectory,
            .sharedPublicDirectory, .applicationSupportDirectory]
        let reserved = special.flatMap { fm.urls(for: $0, in: .allDomainsMask) }
        let contents = try names(root)
        let protectedWorkspace = workspace.resolvingSymlinksInPath().standardizedFileURL.path
        guard app.lastPathComponent == "Prompt Manager.app",
              root.path != "/", root.path != home.path, parent.path != "/",
              !reserved.contains(where: { $0.standardizedFileURL.path == root.path }),
              !root.pathComponents.contains("AppTranslocation"),
              root.resolvingSymlinksInPath().path == root.standardizedFileURL.path,
              protectedWorkspace != root.path, !protectedWorkspace.hasPrefix(root.path + "/"),
              contents.isSubset(of: ["Prompt Manager.app", "mcp", "README.md", ".DS_Store"]),
              isPlain(app, .typeDirectory), isPlain(root.appendingPathComponent("mcp"), .typeDirectory),
              isPlain(root.appendingPathComponent("mcp/build/server.cjs"), .typeRegular),
              fm.isWritableFile(atPath: root.path), fm.isWritableFile(atPath: parent.path),
              try root.resourceValues(forKeys: [.volumeSupportsSwapRenamingKey]).volumeSupportsSwapRenaming == true
        else { throw UpdateError("当前目录无法安全地成对替换应用和 MCP。") }
        let info = try bundleInfo(app)
        try release.requireNewer(than: info)
    }

    private func bundleInfo(_ bundle: URL) throws -> String {
        let data = try Data(contentsOf: bundle.appendingPathComponent("Contents/Info.plist"))
        let info = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        guard info?["CFBundleIdentifier"] as? String == "app.promptmanager.desktop",
              info?["CFBundleExecutable"] as? String == "PromptManager",
              let version = info?["CFBundleShortVersionString"] as? String else {
            throw UpdateError("无法确认应用标识或版本。")
        }
        return version
    }

    private func run(_ tool: String, _ arguments: [String], failure: String) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool)
        process.arguments = arguments
        // In particular, do not inherit DITTONORSRC or DITTO* overrides.
        process.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        let output = Pipe()
        process.standardError = output
        process.standardOutput = output
        try process.run()
        let result = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            NSLog("Prompt Manager update %@ (%d): %@", tool, process.terminationStatus,
                  String(decoding: result.prefix(2048), as: UTF8.self))
            throw UpdateError("\(failure)（\(process.executableURL!.lastPathComponent)，状态码 \(process.terminationStatus)）。")
        }
    }

    func unpack(_ package: PreparedPackage) throws -> URL {
        try validateLocation(package.release)
        try package.verify()
        let stage = parent.appendingPathComponent(".PromptManager-previous-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        do {
            try run("/usr/bin/ditto", ["-x", "-k", "--qtn", package.file.path, stage.path], failure: "无法解压官方 ZIP")
            let next = stage.appendingPathComponent("Prompt Manager.app")
            guard try names(stage).isSubset(of: ["Prompt Manager.app", "mcp", "README.md"]),
                  try "v" + bundleInfo(next) == package.release.tag else { throw UpdateError("ZIP 的应用版本不匹配。") }
            let executable = next.appendingPathComponent("Contents/MacOS/PromptManager")
            let server = stage.appendingPathComponent("mcp/build/server.cjs")
            for path in [executable, server, stage.appendingPathComponent("mcp/skills/optimize/SKILL.md"),
                         stage.appendingPathComponent("mcp/skills/evaluate/SKILL.md")] {
                guard isPlain(path, .typeRegular), path.resolvingSymlinksInPath().path == path.path else {
                    throw UpdateError("ZIP 中缺少应用或配套的 MCP 文件。")
                }
            }
            for url in [next, executable, server] {
                guard try url.resourceValues(forKeys: [.quarantinePropertiesKey]).quarantineProperties?.isEmpty == false
                else { throw UpdateError("解压后的隔离标记缺失。") }
            }
            try run("/usr/bin/lipo", [executable.path, "-verify_arch", "arm64", "x86_64"], failure: "通用架构检查失败")
            try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", next.path], failure: "应用签名校验失败")
            try run("/usr/sbin/spctl", ["--assess", "--type", "execute", "--verbose", next.path],
                    failure: "Gatekeeper 未批准新版应用")
            return stage
        } catch {
            try? fm.removeItem(at: stage)
            throw error
        }
    }

    // Takes ownership of the verified stage. After success the old installation
    // remains at the hidden sibling path (including any local MCP edits).
    func activate(stage: URL, release: MacRelease, launch: (URL) async throws -> Void) async throws {
        var canDiscard = true
        defer { if canDiscard { try? fm.removeItem(at: stage) } }
        // Lock a stable inode outside the exchanged directories across validation,
        // exchange and LaunchServices acceptance, including concurrent app copies.
        let fd = open(parent.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard fd >= 0 else { throw UpdateError("无法锁定便携版目录。") }
        defer { close(fd) }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { throw UpdateError("其他更新正在进行。") }
        try validateLocation(release)
        func swap() throws {
            guard renamex_np(root.path, stage.path, UInt32(RENAME_SWAP)) == 0 else {
                throw UpdateError("系统无法原子交换便携版目录。")
            }
        }
        try swap()
        canDiscard = false
        do { try await launch(app) }
        catch {
            do { try swap() }
            catch { throw UpdateError("旧版完整保留在 \(stage.path)，请从该目录恢复。") }
            canDiscard = true
            throw UpdateError("系统未能打开新版应用，已恢复原版应用和 MCP。")
        }
    }
}
