import AppKit
import CryptoKit
import WebKit

@MainActor
final class ApplicationDelegate: NSObject, NSApplicationDelegate {
    private var host: WebHost?
    private var window: NSWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            guard let resources = Bundle.main.resourceURL else {
                throw WorkspaceError("Missing application resources.")
            }
            let url = try Workspace.location().standardizedFileURL.resolvingSymlinksInPath()
            let workspace = try Workspace(at: url)
            // Scope WebKit's conflict-recovery draft to this SQLite file.
            var bytes = Array(SHA256.hash(data: Data(url.path.utf8)).prefix(16))
            bytes[6] = (bytes[6] & 0x0f) | 0x80
            bytes[8] = (bytes[8] & 0x3f) | 0x80
            let dataStore = WKWebsiteDataStore(forIdentifier: NSUUID(uuidBytes: bytes) as UUID)
            let host = try WebHost(resources: resources, workspace: workspace, dataStore: dataStore)
            self.host = host
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1160, height: 780),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)
            self.window = window
            window.title = "Prompt Manager"
            window.minSize = NSSize(width: 600, height: 400)
            window.isReleasedWhenClosed = false
            window.contentView = host.webView
            window.center()
            installMenus()
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(host.webView)
            NSApp.activate(ignoringOtherApps: true)
            host.load()
        } catch {
            let alert = NSAlert(error: error)
            alert.messageText = "Prompt Manager could not open the workspace"
            alert.informativeText = error.localizedDescription
            alert.runModal()
            NSApp.terminate(nil)
        }
    }

    private func installMenus() {
        let bar = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let menu = NSMenu(title: title)
            let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            item.submenu = menu
            bar.addItem(item)
            return menu
        }
        let app = submenu("Prompt Manager")
        app.addItem(withTitle: "Hide Prompt Manager", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit Prompt Manager", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = submenu("Edit")
        for (title, action, key) in [("Undo", "undo:", "z"), ("Redo", "redo:", "Z"),
                                     ("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
                                     ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let windows = submenu("Window")
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = bar
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

MainActor.assumeIsolated {
    let application = NSApplication.shared
    let delegate = ApplicationDelegate()
    application.setActivationPolicy(.regular)
    application.delegate = delegate
    withExtendedLifetime(delegate) { application.run() }
}
