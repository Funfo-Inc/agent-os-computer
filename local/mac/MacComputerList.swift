import WebKit

/// Lets Agent OS Cloud's menu, in the Mac app's window, show this Mac's own
/// agent computers by name beside the cloud's: CloudComputerList, the other
/// way round. The list is read from this Mac's copy in a view of its own,
/// with the window's sign-in there, and the cloud's page receives only the
/// fields its rows display, through a reply to the requesting frame.
/// The page is decoded as its answer says (`charset=utf-8` from the route):
/// without it WebKit uses the Mac's default, Shift_JIS on a Japanese Mac.
///
/// This Mac has one owner and no password: whoever opens the app is that
/// person, and the window signs them in by itself (`/api/local/enter`). A
/// window that has only ever shown the cloud has no sign-in here yet, so a
/// list that is refused is asked for once more through that entrance.
///
/// While this Mac's VM is not running the answer says so ("starting" or
/// "stopped"), with the computers read the last time, so the menu still shows
/// them by name.
@MainActor
final class MacComputerList: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    static let channel = "agentOSMacComputers"
    /// The rows read last, kept between launches.
    private static let keptKey = "AgentOSMacComputers"
    private weak var windowView: WKWebView?
    private let places: Places
    /// This Mac's VM, as the app knows it: "running", "starting" or "stopped".
    private let run: () -> String
    private var endpoint: URL { places.mac.appendingPathComponent("api/admin/tenants") }
    private var entrance: URL {
        var address = URLComponents(url: places.mac.appendingPathComponent("api/local/enter"), resolvingAgainstBaseURL: false)
        address?.queryItems = [URLQueryItem(name: "next", value: "/api/admin/tenants")]
        return address?.url ?? endpoint
    }
    private var reader: WKWebView?
    private var reply: ((Any?, String?) -> Void)?
    /// This request has been through the entrance: it is not tried again.
    private var entered = false

    init(windowView: WKWebView, places: Places, run: @escaping () -> String) {
        self.windowView = windowView
        self.places = places
        self.run = run
    }

    private var kept: [[String: Any]] {
        (UserDefaults.standard.array(forKey: Self.keptKey) as? [[String: Any]] ?? []).compactMap(Self.row)
    }

    /// One row with the fields a menu row shows, each of the kind it should be.
    private static func row(_ value: [String: Any]) -> [String: Any]? {
        guard let id = value["id"] as? String, let slug = value["slug"] as? String, !slug.isEmpty,
              let status = value["status"] as? String else { return nil }
        let name = (value["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? slug
        return ["id": id, "name": name, "slug": slug, "status": status, "sleeping": value["sleeping"] as? Bool == true]
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.webView === windowView, message.frameInfo.isMainFrame,
              places.page(scheme: origin.protocol, host: origin.host, port: origin.port) == .cloud,
              message.body as? String == "list", windowView != nil else {
            replyHandler(nil, "Unavailable")
            return
        }

        finish("unavailable")
        reply = replyHandler
        entered = false
        let state = run()
        guard state == "running" else { return finish(state) }
        read(endpoint)
    }

    private func read(_ address: URL) {
        guard let windowView else { return finish("unavailable") }
        reader?.navigationDelegate = nil
        reader?.stopLoading()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = windowView.configuration.websiteDataStore
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        reader = view
        view.navigationDelegate = self
        view.load(URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12))
    }

    /// Answers the page: "ready" with the computers just read, or how it
    /// stands with the ones read last.
    private func finish(_ state: String, _ computers: [[String: Any]]? = nil) {
        reader?.navigationDelegate = nil
        reader?.stopLoading()
        reader = nil
        let answer = reply
        reply = nil
        guard let answer else { return }
        var result: [String: Any] = ["state": state, "computers": computers ?? kept]
        if state == "ready" { result["origin"] = places.origin(of: .mac) }
        answer(result, nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let address = action.request.url
        let allowed = webView === reader && (address == endpoint || (entered && address == entrance))
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed, webView === reader { finish("unavailable") }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let http = response.response as? HTTPURLResponse
        let allowed = webView === reader && http?.url == endpoint && http?.statusCode == 200
            && http?.mimeType == "application/json"
        decisionHandler(allowed ? .allow : .cancel)
        guard !allowed, webView === reader else { return }
        // Not signed in on this Mac in this app yet: once more, through the entrance.
        if http?.url == endpoint, http?.statusCode == 401, !entered {
            entered = true
            read(entrance)
        } else {
            finish("unavailable")
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === reader else { return }
        let summary = """
            (() => {
                const { tenants } = JSON.parse(document.body.textContent);
                return tenants.map(({id, name, slug, status, sleeping}) =>
                    ({id, name: name || slug, slug, status, sleeping: sleeping === true}));
            })()
            """
        webView.evaluateJavaScript(summary) { [weak self, weak webView] value, _ in
            guard let self, let webView, webView === self.reader else { return }
            guard let rows = value as? [[String: Any]] else { self.finish("unavailable"); return }
            let computers = rows.compactMap(Self.row)
            UserDefaults.standard.set(computers, forKey: Self.keptKey)
            self.finish("ready", computers)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === reader { finish("unavailable") }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === reader { finish("unavailable") }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === reader { finish("unavailable") }
    }
}
