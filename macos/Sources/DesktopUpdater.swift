import AppKit

@MainActor
final class DesktopUpdater {
    private let running: Bundle
    private let systemInstallation: Bool
    private let download: (MacRelease) async throws -> PreparedPackage
    private let openInstaller: (URL) async throws -> Void
    private let emit: ([String: String]) -> Void
    private var ready: PreparedPackage?
    private var busy = false

    init(running: Bundle = .main,
         systemApp: URL = URL(fileURLWithPath: "/Applications/Prompt Manager.app"),
         systemMCP: URL = URL(fileURLWithPath: "/Library/Application Support/Prompt Manager/mcp/build/server.cjs"),
         download: @escaping (MacRelease) async throws -> PreparedPackage = PreparedPackage.download,
         openInstaller: @escaping (URL) async throws -> Void = { file in
             let installer = URL(fileURLWithPath: "/System/Library/CoreServices/Installer.app")
             _ = try await NSWorkspace.shared.open([file], withApplicationAt: installer,
                                                   configuration: NSWorkspace.OpenConfiguration())
         }, emit: @escaping ([String: String]) -> Void) {
        self.running = running
        let path = running.bundleURL.standardizedFileURL
        systemInstallation = path.path == systemApp.standardizedFileURL.path &&
            FileManager.default.fileExists(atPath: systemMCP.path) &&
            !FileManager.default.fileExists(atPath: path.deletingLastPathComponent().appendingPathComponent("mcp/build/server.cjs").path)
        self.download = download
        self.openInstaller = openInstaller
        self.emit = emit
    }

    deinit { ready?.discard() }

    private func validate(_ release: MacRelease) throws {
        guard let version = running.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String else {
            throw UpdateError("无法读取当前应用的版本号。")
        }
        try release.requireNewer(than: version)
        // Read the on-disk version afresh, including on the second button press.
        do {
            let data = try Data(contentsOf: running.bundleURL.appendingPathComponent("Contents/Info.plist"))
            let info = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
            guard info?["CFBundleIdentifier"] as? String == "app.promptmanager.desktop",
                  let installed = info?["CFBundleShortVersionString"] as? String else {
                throw UpdateError("无法确认安装位置中的应用版本。")
            }
            try release.requireNewer(than: installed)
        }
    }

    private func fail(_ error: Error) {
        ready?.discard()
        ready = nil
        let reason = (error as? UpdateError)?.errorDescription ?? "无法完成更新。"
        let manual = systemInstallation ? "请重试，或前往官方发布页手动更新。" :
            "可从官方发布页下载通用 ZIP，退出应用后在原位置更新应用和 mcp 文件夹。"
        emit(["state": "error", "message": reason + manual])
    }

    func prepare(_ tag: String) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        ready?.discard()
        ready = nil
        do {
            let release = try MacRelease(tag: tag, format: systemInstallation ? .installer : .portable)
            try validate(release)
            emit(["state": "downloading", "message": "正在下载并校验 \(tag) 的通用安装包…"])
            ready = try await download(release)
            let message = systemInstallation ? "系统安装器将一并安装应用和 MCP，并可能请求管理员授权。" :
                "保存工作后即可重启。应用和配套 MCP 将在原位置一起更新。"
            emit(["state": "ready", "message": "\(tag) 已通过 SHA-256 校验。" + message,
                  "actionLabel": systemInstallation ? "打开系统安装器" : "重启并更新"])
        } catch { fail(error) }
    }

    func install() async {
        guard !busy else { return }
        guard let package = ready else { fail(UpdateError("请先下载并校验更新。")); return }
        busy = true
        defer { busy = false }
        do {
            if package.release.format == .portable {
                emit(["state": "installing", "message": "正在校验便携版、检查系统安全策略并准备重启…"])
                try validate(package.release)
                let installation = PortableInstallation(app: running.bundleURL.resolvingSymlinksInPath(),
                                                        workspace: try Workspace.location())
                let stage = try await Task.detached { try installation.unpack(package) }.value
                try await installation.activate(stage: stage, release: package.release) { url in
                    let config = NSWorkspace.OpenConfiguration()
                    config.createsNewApplicationInstance = true
                    if let db = ProcessInfo.processInfo.environment["PROMPT_MANAGER_DB"] {
                        config.environment = ["PROMPT_MANAGER_DB": db]
                    }
                    let launched = try await NSWorkspace.shared.openApplication(at: url, configuration: config)
                    guard launched.processIdentifier != ProcessInfo.processInfo.processIdentifier else {
                        throw UpdateError("新版应用未启动。")
                    }
                }
                package.discard()
                ready = nil
                NSApp.terminate(nil)
                return
            }
            emit(["state": "installing", "message": "正在复核安装包并打开系统安装器…"])
            try await Task.detached { try package.verify() }.value
            try validate(package.release)
            try await openInstaller(package.file)
            // Installer may still be reading the file after our app quits.
            // Leave only handed-off packages in the OS-managed temporary area.
            ready = nil
            emit(["state": "handoff", "message": "已打开系统安装器，请按其提示完成安装。保存工作后退出当前应用，再从“应用程序”打开新版，并重新连接 MCP 客户端。"])
        } catch { fail(error) }
    }
}
