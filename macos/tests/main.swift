import AppKit
import WebKit

// Compiled separately from the application entry point. Use a fresh database
// for every run so a smoke test cannot write to the user's workspace.
@MainActor
func runSmoke() throws {
    let resources = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temporary) }
    let file = temporary.appendingPathComponent("workspace.sqlite3")
    let db = try Workspace(at: file)
    let peer = try Workspace(at: file)
    func require(_ condition: Bool, _ description: String) throws {
        if !condition { throw WorkspaceError(description) }
    }

    try require(try db.read() == #"{"revision":0,"data":null}"#, "Unexpected empty store")
    try require(try peer.write(expected: 1, json: "{}") == -1, "Inserted with stale revision")
    let host = try WebHost(resources: resources, workspace: db, dataStore: .nonPersistent())
    let probe = WKUserScript(source: "window.pmInitialRead = window.promptManagerStore.read()",
                             injectionTime: .atDocumentStart, forMainFrameOnly: true)
    host.webView.configuration.userContentController.addUserScript(probe)
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 700),
                          styleMask: [.titled], backing: .buffered, defer: false)
    window.contentView = host.webView
    window.makeKeyAndOrderFront(nil)
    host.load()

    func waitFor(_ stage: String, _ condition: () -> Bool) throws {
        let deadline = Date().addingTimeInterval(30)
        while !condition() {
            guard Date() < deadline else {
                throw WorkspaceError("Timed out during \(stage); URL=\(host.webView.url?.absoluteString ?? "nil"), loading=\(host.webView.isLoading)")
            }
            if let event = NSApp.nextEvent(matching: .any, until: .distantPast, inMode: .default, dequeue: true) {
                NSApp.sendEvent(event)
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.025))
        }
    }
    func evaluate(_ script: String) throws -> Any? {
        var complete = false
        var value: Any?
        var failure: Error?
        host.webView.evaluateJavaScript(script) { result, error in
            value = result
            failure = error
            complete = true
        }
        try waitFor("JavaScript: " + String(script.prefix(64))) { complete }
        if let failure = failure { throw failure }
        return value
    }
    try waitFor("loading bundled workbench") {
        host.webView.url?.standardizedFileURL.resolvingSymlinksInPath().path == host.page.path && !host.webView.isLoading
    }
    try require(try evaluate("window.pmInitialRead") as? String == #"{"revision":0,"data":null}"#,
                "Bridge unavailable before dist scripts")
    try require(try evaluate("""
        typeof promptManagerUpdater.prepare === 'function' && typeof promptManagerUpdater.install === 'function'
        """) as? Bool == true, "Updater missing from bundled document")
    try require(try evaluate("JSON.parse(promptManagerStore.read()).data.projects.length") as? Int == 0,
                "Fresh workspace should be empty")
    // Create the clipboard fixture through the same UI a new user sees.
    _ = try evaluate("""
        (() => {
          for (const [action, name] of [['newProject','QA'],['newModule','Testing'],['newPrompt','Clipboard']]) {
            document.querySelector('[data-do="'+action+'"]').click();
            document.querySelector('#dialog input[name=name]').value = name;
            document.querySelector('#dialog-form').requestSubmit();
          }
          const p = JSON.parse(promptManagerStore.read());
          p.data.projects[0].prompts[0].body = 'Mac clipboard verification';
          promptManagerStore.write(p.revision, JSON.stringify(p.data));
        })()
        """)
    try waitFor("fixture in editor") { (try? evaluate("document.querySelector('.cm-content')?.textContent") as? String) == "Mac clipboard verification" }
    try require(try evaluate("document.querySelector('.cm-editor') !== null") as? Bool == true,
                "Bundled editor failed to render")
    // Only enable on a disposable graphical runner. Paste the text back
    // through AppKit, which also tests that the workbench wrote plain text.
    if ProcessInfo.processInfo.environment["PROMPT_MANAGER_TEST_CLIPBOARD"] == "1" {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(host.webView)
        let expected = try evaluate("JSON.parse(promptManagerStore.read()).data.projects[0].prompts[0].body") as? String
        guard let expected = expected, !expected.isEmpty else { throw WorkspaceError("Copy fixture unavailable") }
        func click(_ selector: String) throws {
            guard let point = try evaluate("""
                (() => {
                  const button = document.querySelector('\(selector)');
                  button.scrollIntoView({block: 'center'});
                  const r = button.getBoundingClientRect();
                  const x = r.x + r.width / 2, y = r.y + r.height / 2;
                  const hit = document.elementFromPoint(x, y);
                  if (!button.contains(hit)) throw Error('Button obscured by ' + hit?.outerHTML.slice(0, 150));
                  return [x, y];
                })()
                """) as? [NSNumber], point.count == 2 else { throw WorkspaceError("Button unavailable") }
            let y = CGFloat(point[1].doubleValue)
            let local = NSPoint(x: CGFloat(point[0].doubleValue),
                            y: host.webView.isFlipped ? y : host.webView.bounds.height - y)
            let location = host.webView.convert(local, to: nil)
            for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                guard let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: [],
                    timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                    context: nil, eventNumber: 1, clickCount: 1, pressure: 1) else { throw WorkspaceError("Missing click event") }
                NSApp.sendEvent(event)
            }
        }
        // Only the Settings release listing is a fixture. Its BigInt version
        // exceeds the native version range, so prepare fails before any I/O.
        _ = try evaluate("""
            window.fetch = async () => new Response(JSON.stringify({
              tag_name: 'v999999999999999999999.0.0',
              assets: [{name: 'Prompt-Manager-macOS-universal.zip', state: 'uploaded'}]
            }));
            window.pmSmokeTrustedClick = false;
            document.querySelector('#apply-update').addEventListener('click', e => {
              window.pmSmokeTrustedClick = e.isTrusted;
            }, {capture: true, once: true});
            window.addEventListener('pm-update', e => { window.pmSmokeUpdate = e.detail; }, {once: true});
            document.querySelector('#open-settings').click();
            document.querySelector('#check-update').click();
            """)
        try waitFor("Settings to offer the fixture release") {
            (try? evaluate("!document.querySelector('#apply-update').hidden") as? Bool) == true
        }
        try click("#apply-update")
        try waitFor("AppKit mouse click on the Settings update button") {
            (try? evaluate("window.pmSmokeTrustedClick") as? Bool) == true
        }
        do {
            try waitFor("native update response in Settings") {
                (try? evaluate("!document.querySelector('#apply-update').disabled") as? Bool) == true
            }
        } catch {
            let status = try evaluate("document.querySelector('#update-status').textContent") as? String
            throw WorkspaceError("Native update reply timed out after trusted click; Settings displayed \(status ?? "nil")")
        }
        let status = try evaluate("document.querySelector('#update-status').textContent") as? String
        try require(try evaluate("""
            window.pmSmokeUpdate?.state === 'error' && pmSmokeUpdate.message.includes('版本号无效') &&
            document.querySelector('#update-status').textContent === pmSmokeUpdate.message
            """) as? Bool == true, "Expected native version rejection in Settings, received \(status ?? "nil")")
        _ = try evaluate("document.querySelector('#settings-dialog').close()")
        print("Trusted Settings click reached native prepare and displayed its pm-update response.")
        NSPasteboard.general.clearContents()
        try click("#copy-prompt")
        try waitFor("copy button to system pasteboard") { NSPasteboard.general.string(forType: .string) == expected }
        _ = try evaluate("const field = document.createElement('textarea'); document.body.append(field); field.focus(); void 0")
        try require(NSApp.sendAction(NSSelectorFromString("paste:"), to: nil, from: nil), "Paste action unavailable")
        try waitFor("pasting into focused editor") { (try? evaluate("document.activeElement.value") as? String) == expected }
        print("Copy Draft and native paste round-tripped the original text.")
    }
    _ = try evaluate("""
        document.querySelector('[data-do="newProject"]').click();
        document.querySelector('#dialog input[name=name]').value = 'Mac smoke 一';
        document.querySelector('#dialog-form').requestSubmit();
        """)
    func snapshot() throws -> [String: Any] {
        let envelope = try JSONSerialization.jsonObject(with: Data(peer.read().utf8)) as? [String: Any]
        return envelope?["data"] as? [String: Any] ?? [:]
    }
    let projects = try snapshot()["projects"] as? [[String: Any]]
    try require(projects?.contains { $0["name"] as? String == "Mac smoke 一" } == true,
                "Creating a project in the UI did not persist to SQLite")

    let revision = try peer.revision()
    var peerData = try snapshot()
    peerData["from"] = "peer"
    let json = String(decoding: try JSONSerialization.data(withJSONObject: peerData), as: UTF8.self)
    let next = try peer.write(expected: revision, json: json)
    try require(next == revision + 1, "Peer update failed")
    let reply = try evaluate("window.promptManagerStore.write(\(revision), '{}')") as? NSNumber
    try require(reply?.int64Value == -1, "Bridge accepted a stale revision")
    try require(try db.revision() == next, "Stale writer changed the revision")
    try require(try evaluate("window.promptManagerStore.revision()") as? NSNumber == NSNumber(value: next),
                "Bridge did not see the external revision")
    let ok = try evaluate("""
        (() => {
          const store = window.promptManagerStore;
          const {revision, data} = JSON.parse(store.read());
          return data.from === 'peer' && store.write(revision, JSON.stringify({...data, from: 'web'})) === revision + 1;
        })()
        """) as? Bool
    try require(ok == true, "Synchronous read/write failed")
    try require(try snapshot()["from"] as? String == "web", "Peer could not read the WebKit write")
    print("WKWebView document-start bridge, offline editor, UI save, SQLite CAS and peer reads passed.")
}

MainActor.assumeIsolated {
    _ = NSApplication.shared
    NSApp.setActivationPolicy(.accessory)
    NSApp.finishLaunching()
    do {
        try runSmoke()
    } catch {
        fputs("Mac smoke failed: \(error.localizedDescription)\n", stderr)
        exit(1)
    }
}
