import WebKit

/// Lets the Mac's own menu read the cloud switcher's list with the window's cloud
/// sign-in. WebKit sends and renews the cookies on their own origin. The page
/// receives only the fields its rows display, through a reply to the requesting frame.
/// The page is decoded as its answer says (`charset=utf-8` from the route):
/// without it WebKit uses the Mac's default, Shift_JIS on a Japanese Mac.
@MainActor
final class CloudComputerList: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    static let channel = "agentOSCloudComputers"
    private weak var windowView: WKWebView?
    private let places: Places
    private var endpoint: URL { places.cloud.appendingPathComponent("api/admin/tenants") }
    private var reader: WKWebView?
    private var reply: ((Any?, String?) -> Void)?

    init(windowView: WKWebView, places: Places) {
        self.windowView = windowView
        self.places = places
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.webView === windowView, message.frameInfo.isMainFrame,
              places.page(scheme: origin.protocol, host: origin.host, port: origin.port) == .mac,
              message.body as? String == "list", let windowView else {
            replyHandler(nil, "Unavailable")
            return
        }

        finish(["state": "unavailable"])
        let config = WKWebViewConfiguration()
        config.websiteDataStore = windowView.configuration.websiteDataStore
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        reader = view
        reply = replyHandler
        view.navigationDelegate = self
        view.load(URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12))
    }

    private func finish(_ result: [String: Any]) {
        reader?.navigationDelegate = nil
        reader?.stopLoading()
        reader = nil
        let answer = reply
        reply = nil
        answer?(result, nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = webView === reader && action.request.url == endpoint
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed, webView === reader { finish(["state": "unavailable"]) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let http = response.response as? HTTPURLResponse
        let allowed = webView === reader && http?.url == endpoint && http?.statusCode == 200
            && http?.mimeType == "application/json"
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed, webView === reader {
            finish(["state": http?.statusCode == 401 ? "signed-out" : "unavailable"])
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === reader else { return }
        let summary = """
            (() => {
                const { tenants, canCreateWorkspace } = JSON.parse(document.body.textContent);
                const computers = tenants.map(({id, name, slug, status, sleeping}) =>
                    ({id, name: name || slug, slug, status, sleeping: sleeping === true}));
                return { computers, canCreateWorkspace: canCreateWorkspace === true };
            })()
            """
        webView.evaluateJavaScript(summary) { [weak self, weak webView] value, _ in
            guard let self, let webView, webView === self.reader else { return }
            guard var result = value as? [String: Any] else { self.finish(["state": "unavailable"]); return }
            result["state"] = "ready"
            result["origin"] = self.places.origin(of: .cloud)
            self.finish(result)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === reader { finish(["state": "unavailable"]) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === reader { finish(["state": "unavailable"]) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === reader { finish(["state": "unavailable"]) }
    }
}
