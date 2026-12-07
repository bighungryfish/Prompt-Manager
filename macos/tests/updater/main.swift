import AppKit

@main
struct UpdateSmoke {
    static let fm = FileManager.default
    static func check(_ condition: Bool, _ message: String) throws {
        if !condition { throw UpdateError("Smoke: " + message) }
    }

    @MainActor
    static func run() async throws {
        // smoke.sh supplies only temporary fixture paths and freshly built archives.
        let args = CommandLine.arguments
        let temp = URL(fileURLWithPath: args[1]).resolvingSymlinksInPath()
        let appName = "Prompt Manager.app"
        let live = temp.appendingPathComponent("Portable")
        let app = live.appendingPathComponent(appName)
        let newPair = temp.appendingPathComponent("release")
        let db = temp.appendingPathComponent("workspace.sqlite3")
        let workspace = try Workspace(at: db)
        _ = try workspace.write(expected: 0, json: #"{"fixture":"old workspace"}"#)
        let snapshot = try workspace.read()
        try fm.copyItem(at: newPair, to: live)
        let plist = app.appendingPathComponent("Contents/Info.plist")
        var info = try PropertyListSerialization.propertyList(from: Data(contentsOf: plist), format: nil) as! [String: Any]
        let tag = "v" + (info["CFBundleShortVersionString"] as! String)
        info["CFBundleShortVersionString"] = "0.0.0"
        try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: plist)
        let server = live.appendingPathComponent("mcp/build/server.cjs")
        let old = Data("synthetic old MCP".utf8)
        try old.write(to: server)
        let portable = PortableInstallation(app: app, workspace: db)
        let zip = try MacRelease(tag: tag, format: .portable)
        let pkg = try MacRelease(tag: tag, format: .installer)
        for invalid in ["v1.02.3", "v1.2.3\n", "v1.2.3-beta", "../v1.2.3", "v１.2.3", "1.2.3", "v1..3"] {
            try check((try? MacRelease(tag: invalid, format: .portable)) == nil, "accepted invalid tag")
        }
        let newer = try MacRelease(tag: "v1.10.0", format: .portable)
        try newer.requireNewer(than: "1.9.9")
        try check((try? newer.requireNewer(than: "1.10.0")) == nil, "accepted same version")
        try check((try? newer.requireNewer(than: "2.0.0")) == nil, "accepted downgrade")

        func metadata(_ tag: String, _ asset: String, _ digest: String?) throws -> Data {
            var entry = ["name": asset]
            entry["digest"] = digest
            return try JSONSerialization.data(withJSONObject: ["tag_name": tag, "assets": [entry]])
        }
        let zipDigest = args[3]
        let good = try metadata(tag, zip.asset, "sha256:" + zipDigest)
        let missing = try metadata(tag, zip.asset, nil)
        var calls: [URL] = []
        let primary = try await zip.expectedDigest { url in calls.append(url); return good }
        try check(primary == zipDigest && calls == [zip.api], "unexpected primary lookup")
        calls.removeAll()
        let result = try await zip.expectedDigest { url in
            calls.append(url)
            return url == zip.api ? missing : good
        }
        try check(result == zipDigest && calls == [zip.api, MacRelease.manifest], "fallback source/digest")
        for invalid in [try metadata("v9.9.9", zip.asset, "sha256:" + zipDigest),
                        try metadata(tag, pkg.asset, "sha256:" + zipDigest), try metadata(tag, zip.asset, "sha256:no")] {
            let bad = try? await zip.expectedDigest { url in url == zip.api ? missing : invalid }
            try check(bad == nil, "accepted invalid fallback")
        }
        let badPrimary = try metadata(tag, zip.asset, "sha256:no")
        let unexpected = try? await zip.expectedDigest { url in url == zip.api ? badPrimary : good }
        try check(unexpected == nil, "overrode invalid primary digest")
        let redirects = ReleaseRedirects(artifact: zip.package)
        let cdn = URL(string: "https://release-assets.githubusercontent.com/a")
        try check(redirects.permits(original: zip.package, destination: cdn), "blocked release CDN")
        try check(!redirects.permits(original: zip.api, destination: cdn), "redirected metadata")
        try check(!redirects.permits(original: zip.package, destination: URL(string: "https://example.org/a")), "foreign CDN")

        func stage(_ release: MacRelease) throws -> PreparedPackage {
            let archive = URL(fileURLWithPath: release.format == .portable ? args[2] : args[4])
            let download = temp.appendingPathComponent(UUID().uuidString)
            try fm.copyItem(at: archive, to: download)
            return try PreparedPackage.stage(release: release, download: download,
                digest: release.format == .portable ? zipDigest : args[5], in: temp)
        }
        let prepared = try stage(zip)
        defer { prepared.discard() }
        let incomplete = temp.appendingPathComponent("incomplete")
        try Data("partial bytes".utf8).write(to: incomplete)
        let before = Set(try fm.contentsOfDirectory(atPath: temp.path))
        let partial = try? PreparedPackage.stage(release: zip, download: incomplete, digest: zipDigest, in: temp)
        let after = Set(try fm.contentsOfDirectory(atPath: temp.path))
        try check(partial == nil && after == before.subtracting(["incomplete"]), "partial download survived staging")
        // Exercise real quarantine propagation, signature, both slices, and
        // this runner's Gatekeeper policy. Never launch a downloaded executable.
        do {
            let staged = try portable.unpack(prepared)
            try fm.removeItem(at: staged)
            print("Gatekeeper accepted this quarantined fixture.")
        } catch let error as UpdateError where error.localizedDescription.contains("spctl") {
            print("Gatekeeper refused this quarantined fixture: \(error.localizedDescription)")
        }
        try check(try Data(contentsOf: server) == old, "assessment modified live MCP")
        // Test the transaction independently of machine policy using local
        // build output and a LaunchServices stand-in that never opens an app.
        func candidate() throws -> URL {
            let dir = temp.appendingPathComponent(UUID().uuidString)
            try fm.copyItem(at: newPair, to: dir)
            return dir
        }
        let newServer = try Data(contentsOf: newPair.appendingPathComponent("mcp/build/server.cjs"))
        let rejected = try candidate()
        var attemptedLaunch = false
        do {
            try await portable.activate(stage: rejected, release: zip) { url in
                try check(url == app && (try Data(contentsOf: server)) == newServer, "pair not visible at relaunch")
                attemptedLaunch = true
                throw UpdateError("fixture launch refusal")
            }
            throw UpdateError("Smoke: launch refusal ignored")
        } catch let error as UpdateError where error.localizedDescription.contains("已恢复") {}
        try check(attemptedLaunch && (try Data(contentsOf: server)) == old, "rollback did not restore MCP")
        try portable.validateLocation(zip) // old app version was restored too
        let unrelated = live.appendingPathComponent("user-file")
        try old.write(to: unrelated)
        try check((try? portable.validateLocation(zip)) == nil, "would move unrelated data")
        try fm.removeItem(at: unrelated)
        let backup = try candidate()
        try await portable.activate(stage: backup, release: zip) { url in
            try check(url == app && (try Data(contentsOf: server)) == newServer, "portable path changed")
        }
        try check(try Data(contentsOf: backup.appendingPathComponent("mcp/build/server.cjs")) == old, "backup lost")
        try check(try workspace.read() == snapshot, "workspace changed")

        // Use the old bundle copy as a synthetic system installation. Its
        // adjacent MCP is moved inside the test directory to model /Library.
        let systemServer = temp.appendingPathComponent("system-mcp")
        try fm.moveItem(at: backup.appendingPathComponent("mcp/build/server.cjs"), to: systemServer)
        let fixtureApp = backup.appendingPathComponent(appName)
        let running = Bundle(url: fixtureApp)!
        var events: [[String: String]] = []
        var opened: [URL] = []
        var stagedFile: URL?
        let updater = DesktopUpdater(running: running, systemApp: fixtureApp, systemMCP: systemServer,
            download: { release in
                try check(release.asset == pkg.asset, "wrong installer format")
                let package = try stage(release)
                stagedFile = package.file
                return package
            }, openInstaller: { opened.append($0) }, emit: { events.append($0) })
        await updater.install()
        try check(events.last?["state"] == "error" && opened.isEmpty, "install before prepare")
        await updater.prepare(tag)
        try check(events.suffix(2).compactMap { $0["state"] } == ["downloading", "ready"] && opened.isEmpty, "prepare launched")
        try Data("changed after prepare".utf8).write(to: stagedFile!)
        await updater.install()
        try check(events.last?["state"] == "error" && opened.isEmpty, "tampered package handed off")
        await updater.prepare(tag)
        await updater.install()
        try check(events.suffix(2).compactMap { $0["state"] } == ["installing", "handoff"], "missing final handoff")
        try check(opened.count == 1 && fm.fileExists(atPath: opened[0].path), "Installer lost its package")
        print("Native update validation, paired swap, rollback, tamper rejection and Installer handoff passed.")
    }

    static func main() async {
        do { try await run() }
        catch { fputs("Update smoke failed: \(error)\n", stderr); exit(1) }
    }
}
