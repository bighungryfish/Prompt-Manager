import AppKit
import WebKit

@MainActor
final class WebHost: NSObject, WKUIDelegate, WKNavigationDelegate {
    private struct WriteRequest: Decodable {
        let revision: Int64
        let json: String

        init(from decoder: Decoder) throws {
            var args = try decoder.unkeyedContainer()
            revision = try args.decode(Int64.self)
            json = try args.decode(String.self)
            guard args.isAtEnd else { throw WorkspaceError("Invalid write arguments") }
        }
    }

    let webView: WKWebView
    let page: URL
    private let workspace: Workspace
    // Only the injected closure knows these prompt names. A raw page prompt
    // with a public method name cannot skip the wrapper's click check.
    private let updatePrompt: String
    private lazy var updater = DesktopUpdater { [weak self] detail in
        guard let self = self, self.isTrusted(self.webView.url) else { return }
        self.webView.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('pm-update', {detail}));",
            arguments: ["detail": detail], in: nil, in: .page) { result in
                if case .failure(let error) = result {
                    NSLog("Prompt Manager pm-update delivery: %@", error.localizedDescription)
                }
            }
    }

    init(resources: URL, workspace: Workspace, dataStore: WKWebsiteDataStore) throws {
        self.workspace = workspace
        let updatePrompt = "pm.update." + UUID().uuidString
        self.updatePrompt = updatePrompt
        let page = resources.appendingPathComponent("dist/index.html").standardizedFileURL.resolvingSymlinksInPath()
        self.page = page
        guard FileManager.default.isReadableFile(atPath: page.path) else {
            throw WorkspaceError("The bundled dist/index.html is missing.")
        }
        let script = try String(contentsOf: resources.appendingPathComponent("bridge.js"), encoding: .utf8)
        let argument = String(decoding: try JSONEncoder().encode(page.absoluteString), as: UTF8.self)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = dataStore
        config.userContentController.addUserScript(WKUserScript(
            source: "(\(script))(\(argument), '\(updatePrompt)')", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    func load() {
        webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    private func isTrusted(_ url: URL?) -> Bool {
        guard let url = url, url.isFileURL, url.query == nil, url.fragment == nil else { return false }
        return url.standardizedFileURL.resolvingSymlinksInPath().path == page.path
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true && isTrusted(action.request.url) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
              isTrusted(action.sourceFrame.request.url), let url = action.request.url,
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil else { return }
        NSWorkspace.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.isForMainFrame && isTrusted(response.response.url) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard webView === self.webView, frame.isMainFrame, isTrusted(frame.request.url) else {
            completionHandler(nil)
            return
        }
        do {
            switch prompt {
            case "pm.read": completionHandler(try workspace.read())
            case "pm.revision": completionHandler(String(try workspace.revision()))
            case "pm.write":
                let args = try JSONDecoder().decode(WriteRequest.self, from: Data((defaultText ?? "").utf8))
                completionHandler(String(try workspace.write(expected: args.revision, json: args.json)))
            case updatePrompt + ".prepare":
                guard isTrusted(webView.url), let tag = defaultText else { completionHandler(nil); return }
                completionHandler("accepted")
                Task { await updater.prepare(tag) }
            case updatePrompt + ".install":
                guard isTrusted(webView.url), defaultText == "" else { completionHandler(nil); return }
                completionHandler("accepted")
                Task { await updater.install() }
            default: completionHandler(nil)
            }
        } catch {
            NSLog("Prompt Manager store: %@", error.localizedDescription)
            completionHandler(nil)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() }
}
