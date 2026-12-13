// One window of Agent OS for Mac: a web view on this Mac's copy or on Agent OS
// Cloud, with the top of the window, what its page asks of it, links and
// downloads. The app opens as many as the person asks for (AgentOS.swift),
// so this Mac's copy and an agent computer in the cloud can be on screen side
// by side. What the windows share stays with the app: the VM, the one tap on
// this Mac's sound, the one meeting card.

import AVFoundation
import Cocoa
import WebKit

final class AppWindow: NSObject, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate,
    WKScriptMessageHandler
{
    /// The app: this Mac's VM, and what every window shares.
    private unowned let app: AppDelegate
    /// Which of the app's windows this is, from 0. Its frame is kept under a
    /// name of its own, so each opens where it was left.
    let slot: Int
    private(set) var window: NSWindow?
    private(set) var webView: WKWebView?
    /// Back and Forward beside the window buttons, and what tells them whether
    /// there is a page to go to.
    private var backButton: NSButton?
    private var forwardButton: NSButton?
    private var historyWatch: [NSKeyValueObservation] = []
    /// How far below the top edge the page starts: nothing, or `barHeight`.
    private var pageTop: NSLayoutConstraint?
    /// How tall a title bar is on this Mac: the strip the window buttons sit in.
    private var barHeight: CGFloat = 0
    /// The page draws the top of the window itself (see `dressWindowTop`).
    /// Kept between launches, so the window opens the way it was left.
    private var pageDrawsTop = UserDefaults.standard.bool(forKey: "AgentOSPageDrawsTop")
    private var fullScreen = false
    /// The page's light or dark follows macOS (`followMacAppearance`).
    private var appearanceWatch: NSKeyValueObservation?
    /// Windows the page opened blank, held until they are given an address (see `createWebViewWith`).
    private var popupRelays: [WKWebView] = []
    /// Each download in progress: the number the page knows it by, and where
    /// it is being saved, to say so when it ends (see "Downloads").
    private var downloadTargets: [ObjectIdentifier: (id: String, target: URL)] = [:]
    /// The files saved since the app opened, by that number: the page can show
    /// one of these in Finder, and nothing else.
    private var savedDownloads: [String: URL] = [:]
    private var downloadCount = 0
    /// The page of this Mac's copy the window showed last, so a window that
    /// turned to the cloud and back returns to it (`turn`). Kept while the
    /// app runs.
    private var lastMacPage: URL?
    /// The copy the window shows: this Mac's or Agent OS Cloud.
    private(set) var place: Place
    /// The copy the person chose for it, kept between launches
    /// (`AppDelegate.rememberWindows`). `place` differs only while a cloud
    /// that cannot be reached falls back to this Mac (`cloudUnreachable`).
    private(set) var chosenPlace: Place
    /// The copy of the page the window last showed for real: what a cloud
    /// that cannot be reached falls back from (`cloudUnreachable`).
    private var committedPlace: Place?
    /// A page of its copy a new window was asked to open on, until it has.
    private var firstAddress: URL?
    /// What this window's page last asked the meeting card to say. The app
    /// has one card, and decides which window it speaks for
    /// (`AppDelegate.meetingPrompt`).
    var meetingConfig: MeetingPromptConfig?
    /// Closed for good (`end`): nothing is told to its page any more.
    private var ended = false

    init(app: AppDelegate, slot: Int, place: Place, address: URL? = nil) {
        self.app = app
        self.slot = slot
        self.place = place
        chosenPlace = place
        firstAddress = address.flatMap { places.page($0) == place ? $0 : nil }
    }

    /// On screen, or in the Dock: not closed to the menu bar.
    var isOnScreen: Bool { window.map { $0.isVisible || $0.isMiniaturized } ?? false }

    // MARK: Window

    /// Shows the window with its copy in it, making it the first time.
    /// `front`: in front of everything, with the keyboard. Without it the
    /// window only comes back on screen, because the person is in another one.
    func show(front: Bool = true) {
        app.restoreMeetingCapture(of: self)
        if window == nil {
            let config = WKWebViewConfiguration()
            config.userContentController.add(self, name: windowChannel)
            // The page plays what this Mac's sound tap hands it into a stream it
            // records (a meeting's other side). That starts when the app answers,
            // not at a click, and WebKit would otherwise leave it silent.
            config.mediaTypesRequiringUserActionForPlayback = []
            let view = WKWebView(frame: .zero, configuration: config)
            config.userContentController.addScriptMessageHandler(CloudComputerList(windowView: view, places: places),
                                                                contentWorld: .page, name: CloudComputerList.channel)
            config.userContentController.addScriptMessageHandler(
                MacComputerList(windowView: view, places: places, run: { [weak self] in self?.app.macRun ?? "stopped" }),
                contentWorld: .page, name: MacComputerList.channel)
            view.uiDelegate = self
            view.navigationDelegate = self
            view.allowsBackForwardNavigationGestures = true
            followMacAppearance(view)
            let win = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 1320, height: 880),
                styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                backing: .buffered, defer: false)
            win.title = "Agent OS"
            win.isReleasedWhenClosed = false
            win.delegate = self
            window = win
            webView = view
            dressWindowTop(win, for: view)
            // The first window keeps the name the one window always had.
            let name = slot == 0 ? "AgentOSMainWindow" : "AgentOSWindow\(slot + 1)"
            win.setFrameAutosaveName(name)
            // Where it was left. A window with no place yet opens in the
            // middle, a step away from one that is there already.
            if !win.setFrameUsingName(name) {
                win.center()
                var steps = 0
                while app.hasWindow(at: win.frame, besides: self), steps < AppDelegate.mostWindows {
                    win.cascadeTopLeft(from: win.cascadeTopLeft(from: .zero))
                    steps += 1
                }
            }
        }
        loadPlace()
        if front {
            NSApp.activate(ignoringOtherApps: true)
            window?.makeKeyAndOrderFront(nil)
        } else if let window, !window.isVisible, !window.isMiniaturized {
            window.orderFront(nil)
        }
    }

    /// Off the screen, with its page as it is (an update of this Mac's VM, quitting).
    func hide() {
        window?.orderOut(nil)
    }

    /// The window the person works in now: what the menus act on.
    func windowDidBecomeKey(_ notification: Notification) {
        app.used(self)
    }

    // MARK: This Mac and Agent OS Cloud

    /// Puts the copy `place` names in the window, unless it is there already.
    /// This Mac's copy before its VM is up is a page that says so.
    private func loadPlace() {
        guard let view = webView else { return }
        window?.title = place == .cloud ? "Agent OS Cloud" : "Agent OS"
        if isUp(place), firstAddress == nil, let shown = view.url, places.window(shown) == place { return }
        let page = firstAddress
            ?? (place == .mac ? lastMacPage ?? places.firstPage(of: .mac) : places.firstPage(of: place))
        if isUp(place) {
            firstAddress = nil
            view.load(URLRequest(url: page))
        } else {
            showWaiting(in: view)
        }
    }

    /// Comes to the front with its copy, for a person who picked that copy
    /// in another window, a menu or a link (`AppDelegate.show`): each copy
    /// has a window of its own. `address`: a page of that copy to show in
    /// it. A window that fell back to this Mac from a cloud it could not
    /// reach (`cloudUnreachable`) turns back to the cloud.
    func bringForward(on target: Place, at address: URL? = nil) {
        if place != target {
            turn(to: target, at: address)
            return
        }
        if let address, places.window(address) == place { firstAddress = address }
        // This Mac's copy is not up: start it, and the window shows it once it is.
        if place == .mac { app.startIfDown() }
        show()
    }

    /// The person is done with this copy here (`{ place, leave: true }`: Back
    /// to This Mac after linking it, Use Agent OS on this Mac instead): the
    /// window on the other copy comes to the front and this one closes. With
    /// none there, this one turns to it, as the one window always did.
    private func leave(for next: Place) {
        guard next != place else { return show() }
        guard let there = app.window(on: next, besides: self) else { return turn(to: next) }
        there.bringForward(on: next)
        window?.performClose(nil)
    }

    /// Shows the other copy in this window itself: when the person leaves
    /// this copy and no window shows the other one (`leave`), and for a
    /// cloud that fell back to this Mac. Another page ends what this one is
    /// doing, so not while it records a meeting or holds the microphone: the
    /// person is told to stop first. `address`: a page of that copy to open,
    /// instead of its first page.
    func turn(to next: Place, at address: URL? = nil) {
        if next != place, pageIsRecording() {
            alert(
                "Stop the recording first",
                "Switching to \(next.name) would end what this page is recording. Stop the recording, then switch.")
            return
        }
        if place == .mac, next != .mac, let shown = webView?.url, places.window(shown) == .mac { lastMacPage = shown }
        firstAddress = address.flatMap { places.window($0) == next ? $0 : nil }
        place = next
        chosenPlace = next
        UserDefaults.standard.set(next.rawValue, forKey: "AgentOSPlace")
        app.rememberWindows()
        // This Mac's copy is not up: start it, and the window shows it once it is.
        if next == .mac { app.startIfDown() }
        show()
    }

    /// The copy can be shown: the cloud always, this Mac's while its VM runs.
    private func isUp(_ copy: Place) -> Bool {
        app.isUp(copy)
    }

    /// The page in the window records a meeting, or holds the microphone
    /// (dictation, a voice call, a paused recording keeps it too).
    func pageIsRecording() -> Bool {
        guard let view = webView else { return false }
        return view.microphoneCaptureState != .none || app.hearsSystemAudio(self)
    }

    /// The page this Mac's copy shows until its VM is up: the steps of the
    /// start as they finish, or that it stopped or could not start
    /// (`AppDelegate.waitingPage`).
    private func showWaiting(in view: WKWebView) {
        // No top of its own: it starts under the strip for the window buttons.
        pageDrawsTop = false
        layOutTop()
        view.loadHTMLString(app.waitingPage(), baseURL: nil)
    }

    /// This Mac's VM is not running any more. A window on this Mac's copy
    /// that shows no page of it (it was waiting already) says how it stands
    /// now; a page that is there stays until the person or the app leaves it.
    func macWentDown() {
        guard place == .mac, let view = webView, places.window(view.url ?? blankPage) != .mac else { return }
        showWaiting(in: view)
    }

    /// Ticks the next step on the page that says how far the start is,
    /// without loading it again. A page that is not there yet (still
    /// loading) is loaded afresh at the step reached.
    func updateWaiting() {
        guard place == .mac, case .starting = app.state, let view = webView,
              places.window(view.url ?? blankPage) != .mac else { return }
        view.evaluateJavaScript("window.agentOSStartStep?.(\(app.startSteps)) === true") { [weak self] result, _ in
            guard let self, (result as? Bool) != true, case .starting = self.app.state, let view = self.webView,
                  places.window(view.url ?? blankPage) != .mac else { return }
            self.showWaiting(in: view)
        }
    }

    /// This Mac's copy is up. After a restart the page in the window belongs
    /// to the VM that was stopped.
    func macCameUp(restarted: Bool, front: Bool) {
        guard place == .mac else { return }
        if restarted { webView?.load(URLRequest(url: appURL)) }
        show(front: front)
    }

    /// Agent OS Cloud could not be opened (most often: no internet), and the
    /// person is told why. With a window on this Mac's copy, that one comes
    /// forward and this one waits out of sight until the cloud is picked
    /// again (it is still the cloud's: `AppDelegate.window(on:)`). Without,
    /// this Mac's copy is shown in this one instead. Either way the choice is
    /// kept, so the next launch tries the cloud again. A page of the cloud
    /// already on screen stays: only a cloud that never opened gives way.
    private func cloudUnreachable(_ error: NSError) {
        guard place == .cloud, committedPlace != .cloud else { return }
        let box = NSAlert()
        box.messageText = "Agent OS Cloud can't be reached"
        box.addButton(withTitle: "OK")
        let shownIn: NSWindow?
        if let mac = app.window(on: .mac, besides: self) {
            let failed = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL
            firstAddress = failed.flatMap { places.window($0) == .cloud ? $0 : nil }
            webView?.load(URLRequest(url: blankPage))
            hide()
            mac.bringForward(on: .mac)
            box.informativeText = "\(error.localizedDescription)\n\nTo try again, choose Agent OS Cloud in the View menu."
            shownIn = mac.window
        } else {
            place = .mac
            app.startIfDown()
            loadPlace()
            box.informativeText = "\(error.localizedDescription)\n\nAgent OS on this Mac is shown instead. To try again, choose Agent OS Cloud in the View menu."
            shownIn = window
        }
        if let shownIn, shownIn.isVisible { box.beginSheetModal(for: shownIn) } else { box.runModal() }
    }

    /// The errors that mean the cloud could not be reached at all.
    private func isUnreachable(_ error: NSError) -> Bool {
        guard error.domain == NSURLErrorDomain else { return false }
        return [
            NSURLErrorNotConnectedToInternet, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost,
            NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorDNSLookupFailed,
            NSURLErrorSecureConnectionFailed, NSURLErrorInternationalRoamingOff, NSURLErrorDataNotAllowed,
        ].contains(error.code)
    }

    // MARK: Window top

    /// The top of the window. It has no title bar to look at: the three window
    /// buttons sit on the page, with Back, Forward and Reload beside them.
    ///
    /// The page says which of two layouts it wants (`windowScript`):
    ///
    ///   - "page": it draws the top itself and leaves room for the buttons.
    ///     The web app's main screen does, so its sidebar reaches the top edge
    ///     and its own header is the top row.
    ///   - "bar": it does not (a sign-in page, an older web app). It then
    ///     starts under a strip as tall as a title bar, in the page's colour.
    private func dressWindowTop(_ win: NSWindow, for view: WKWebView) {
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.titlebarSeparatorStyle = .none
        barHeight = win.frame.height - win.contentLayoutRect.height
        // The colour the page last had, so a dark page does not open in a white window.
        let last = UserDefaults.standard.array(forKey: "AgentOSWindowColour") as? [Int] ?? []
        if last.count == 3 { paintWindow(red: last[0], green: last[1], blue: last[2]) }
        else { paintWindow(red: 255, green: 255, blue: 255) }

        let holder = NSView()
        view.translatesAutoresizingMaskIntoConstraints = false
        holder.addSubview(view)
        let top = view.topAnchor.constraint(equalTo: holder.topAnchor)
        NSLayoutConstraint.activate([
            top,
            view.leadingAnchor.constraint(equalTo: holder.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: holder.trailingAnchor),
            view.bottomAnchor.constraint(equalTo: holder.bottomAnchor),
        ])
        pageTop = top
        win.contentView = holder
        layOutTop()
        giveWindowScript()

        let back = barButton("Back", symbol: "chevron.left", #selector(goBack))
        let forward = barButton("Forward", symbol: "chevron.right", #selector(goForward))
        let reload = barButton("Reload", symbol: "arrow.clockwise", #selector(reloadPage))
        backButton = back
        forwardButton = forward
        let row = NSStackView(views: [back, forward, reload])
        row.orientation = .horizontal
        row.spacing = 2
        row.edgeInsets = NSEdgeInsets(top: 0, left: 6, bottom: 0, right: 0)
        row.frame = NSRect(origin: .zero, size: row.fittingSize)
        let beside = NSTitlebarAccessoryViewController()
        beside.view = row
        beside.layoutAttribute = .leading
        win.addTitlebarAccessoryViewController(beside)

        historyWatch = [
            view.observe(\.canGoBack, options: [.initial, .new]) { [weak self] view, _ in
                self?.backButton?.isEnabled = view.canGoBack
            },
            view.observe(\.canGoForward, options: [.initial, .new]) { [weak self] view, _ in
                self?.forwardButton?.isEnabled = view.canGoForward
            },
        ]
    }

    private func barButton(_ name: String, symbol: String, _ action: Selector) -> NSButton {
        let size = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium)
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)?.withSymbolConfiguration(size)
        let button = NSButton(image: image ?? NSImage(), target: self, action: action)
        button.bezelStyle = .toolbar
        // A plain sign until the mouse is over it.
        button.showsBorderOnlyWhileMouseInside = true
        button.toolTip = name
        button.setAccessibilityLabel(name)
        button.widthAnchor.constraint(equalToConstant: 28).isActive = true
        return button
    }

    /// Where the page starts: at the top edge when it draws the top itself
    /// (and in full screen, where there are no window buttons), under the
    /// strip otherwise.
    private func layOutTop() {
        pageTop?.constant = pageDrawsTop || fullScreen ? 0 : barHeight
    }

    /// What every page in the window is given before it runs.
    ///
    /// Only the web app's own page, of either copy, is marked: the script
    /// compares the page's origin with the two (Places.swift), so a page that
    /// is neither gets nothing. The window checks every message's origin
    /// again, which is what keeps any other page from using it; the marks only
    /// tell the web app what the window can do.
    ///
    /// It marks <html> as being inside the Mac app and says how tall the strip
    /// for the window buttons is, both for the web app's styles. `data-mac-places`
    /// says the app shows This Mac and Agent OS Cloud (`{ place: "mac" | "cloud" }`
    /// shows the other in its own window; with `leave: true` this window
    /// closes once that one is in front, or turns to it when there is none),
    /// and `data-mac-place` which of the two this page is. Two more marks
    /// are for a meeting recording: `data-mac-audio` says the window records
    /// what this Mac plays (the page asks with `{ audio: "start" }`), and
    /// `data-mac-chromium` names a browser on this Mac that records one tab's
    /// sound, which the page can be opened in (`{ openInBrowser: address }`).
    /// `data-mac-permissions` says the window knows what macOS lets the app use
    /// (`{ permissions: { do: "read" } }`, see "What macOS allows").
    /// `data-mac-downloads` says the window tells the page how each file it
    /// saves goes, and shows a saved one in Finder (`{ download: { do: "show",
    /// id } }`, see "Downloads").
    /// `data-mac-notifications` says the app shows the Inbox's notifications
    /// as macOS notifications: it asks the page what is unread
    /// (`agent-os:mac-notifications` with `{ do: "check" }`), the page answers
    /// `{ notifications: { … } }`, and a click on a banner has the page open
    /// one (`{ do: "open", path, id }`). See Notifications.swift.
    /// `data-mac-windows` says the app opens more than one window: the page
    /// asks for another beside this one with `{ openWindow: { place, address } }`,
    /// on a copy or on one page of it (an agent computer in its menu).
    /// `data-mac-coding-folders` says the window keeps the folders a coding
    /// agent may work in (`{ codingFolders: { do: "read" } }`, see "Folders for
    /// coding agents"): this Mac's page only, whose agents run here.
    /// `{ checkForUpdates: true }`, from this Mac's page, has Sparkle look for a
    /// newer app now; it needs no mark, since a window that does not know it
    /// skips it. The script tells the window which layout the page wants:
    /// "page" while something on it is marked `data-mac-chrome="page"`. And it
    /// lets the page move the window:
    /// a web view takes every click, so nothing would move the window by its
    /// top. A press on a part marked `data-mac-drag`, and not on a control
    /// inside it, is handed to the window.
    private func windowScript() -> String {
        """
        (function () {
          var here = location.origin;
          var place = here === "\(places.origin(of: .mac))" ? "mac" : here === "\(places.origin(of: .cloud))" ? "cloud" : null;
          if (!place) return;
          var root = document.documentElement;
          root.setAttribute("data-mac-app", "");
          root.setAttribute("data-mac-audio", "");
          root.setAttribute("data-mac-meeting-prompts", "");
          root.setAttribute("data-mac-permissions", "");
          root.setAttribute("data-mac-downloads", "");
          if (place === "mac") root.setAttribute("data-mac-coding-folders", "");
          root.setAttribute("data-mac-places", "");
          root.setAttribute("data-mac-place", place);
          root.setAttribute("data-mac-windows", "");
          root.setAttribute("data-mac-notifications", "");
          \(chromiumBrowser().map { "root.setAttribute(\"data-mac-chromium\", \"\($0.name)\");" } ?? "")
          root.style.setProperty("--mac-bar-height", "\(Int(fullScreen ? 0 : barHeight))px");
          var tell = function (what) {
            try { window.webkit.messageHandlers.\(windowChannel).postMessage(what); } catch (error) {}
          };

          var said = null;
          var say = function () {
            var wants = document.querySelector('[data-mac-chrome="page"]') ? "page" : "bar";
            if (wants !== said) { said = wants; tell({ top: wants }); }
          };
          var waiting = false;
          var soon = function () {
            if (waiting) return;
            waiting = true;
            requestAnimationFrame(function () { waiting = false; say(); });
          };
          var watch = function () {
            say();
            new MutationObserver(soon).observe(document.body, {
              childList: true, subtree: true, attributes: true, attributeFilter: ["data-mac-chrome"]
            });
          };
          if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
          else watch();

          // The page's colour for the window, again whenever it turns light
          // or dark (the `dark` class on <html>). Drawn on a canvas and read
          // back, because the page states its colours as `oklch(…)`, which
          // only the browser can turn into red, green and blue. Read at once,
          // not on the next frame: a hidden window gets no frames, and macOS
          // can turn dark while the window is minimised.
          var colour = function () {
            if (!document.body) return;
            var canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            var pen = canvas.getContext("2d");
            pen.fillStyle = "#fff";
            pen.fillRect(0, 0, 1, 1);
            pen.fillStyle = getComputedStyle(document.body).backgroundColor;
            pen.fillRect(0, 0, 1, 1);
            var dot = pen.getImageData(0, 0, 1, 1).data;
            tell({ background: [dot[0], dot[1], dot[2]] });
          };
          var wasDark = root.classList.contains("dark");
          new MutationObserver(function () {
            var dark = root.classList.contains("dark");
            if (dark !== wasDark) { wasDark = dark; colour(); }
          }).observe(root, { attributes: true, attributeFilter: ["class"] });

          var controls = 'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], ' +
            '[role="menuitem"], [role="tab"], [role="combobox"], [role="switch"], [role="slider"], ' +
            '[contenteditable]:not([contenteditable="false"]), [draggable="true"], [data-mac-no-drag]';
          document.addEventListener("mousedown", function (event) {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            var at = event.target instanceof Element ? event.target : null;
            if (!at || !at.closest("[data-mac-drag]") || at.closest(controls)) return;
            if (getComputedStyle(at).cursor === "pointer") return;
            event.preventDefault();
            tell({ press: event.detail });
          }, true);
        })();
        """
    }

    /// Gives the script to pages loaded from now on, with the strip's height
    /// as it is now, and tells the page that is open.
    private func giveWindowScript() {
        guard let view = webView else { return }
        let scripts = view.configuration.userContentController
        scripts.removeAllUserScripts()
        scripts.addUserScript(
            WKUserScript(source: windowScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let height = Int(fullScreen ? 0 : barHeight)
        view.evaluateJavaScript("document.documentElement.style.setProperty('--mac-bar-height', '\(height)px')")
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == windowChannel, message.webView === webView, message.frameInfo.isMainFrame,
              let said = message.body as? [String: Any]
        else { return }
        // Only the web app's own page, of either copy, talks to the window.
        // Any other page that got into it is not heard at all.
        let origin = message.frameInfo.securityOrigin
        guard let from = places.page(scheme: origin.protocol, host: origin.host, port: origin.port) else { return }
        if let prompt = said["meetingPrompt"] as? [String: Any] {
            // This Mac's page while its VM is up; the cloud's whenever it is shown.
            guard isUp(from) else { return }
            app.meetingPrompt(prompt, from: self)
        }
        if let top = said["top"] as? String {
            pageDrawsTop = top == "page"
            UserDefaults.standard.set(pageDrawsTop, forKey: "AgentOSPageDrawsTop")
            layOutTop()
        }
        if let colour = said["background"] as? [NSNumber], colour.count == 3 {
            paintWindow(red: colour[0].intValue, green: colour[1].intValue, blue: colour[2].intValue)
        }
        if let presses = said["press"] as? Int {
            if presses >= 2 { titleBarDoubleClick() } else { moveWindow() }
        }
        if let audio = said["audio"] as? String {
            if audio == "start" { app.startSystemAudio(for: self) } else { app.stopSystemAudio(for: self) }
        }
        if let address = said["openInBrowser"] as? String { openInChromium(address, from: from) }
        if let report = said["notifications"] as? [String: Any], isUp(from) {
            app.inboxNotifications.heard(report, from: self, place: from)
        }
        if let asked = said["download"] as? [String: Any], asked["do"] as? String == "show",
           let id = asked["id"] as? String
        {
            showDownload(id)
        }
        if let asked = said["permissions"] as? [String: Any], let what = asked["do"] as? String {
            permissions(what, for: asked["what"] as? String)
        }
        if let asked = said["codingFolders"] as? [String: Any], let what = asked["do"] as? String {
            // This Mac's page only: its agents are the ones that work in a folder here.
            guard from == .mac, case .running = app.state else { return }
            codingFolders(what, asked)
        }
        if said["checkForUpdates"] as? Bool == true, from == .mac {
            // Settings → Overview's "Check for updates": the page looks for a
            // release itself; a newer app is Sparkle's, in its own window.
            app.checkForNewerApp()
        }
        if let asked = said["place"] as? String, let next = Place(rawValue: asked) {
            // The other copy in its own window; this one stays as it is.
            // `leave`: the person is done here, and this window closes.
            let leaving = said["leave"] as? Bool == true
            // After this message is done with: leaving may ask the person first.
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                if leaving {
                    self.leave(for: next)
                } else if next == self.place {
                    self.show()
                } else {
                    self.app.show(next)
                }
            }
        }
        if let asked = said["openWindow"] as? [String: Any], let name = asked["place"] as? String,
           let next = Place(rawValue: name)
        {
            // Another window beside this one, which stays as it is: on a
            // copy, or on one page of that copy's web app (an agent computer
            // picked in the page's menu). No other address opens a window.
            let address = (asked["address"] as? String).flatMap { URL(string: $0) }
                .flatMap { places.page($0) == next ? $0 : nil }
            DispatchQueue.main.async { [weak self] in self?.app.newWindow(on: next, at: address) }
        }
    }

    // MARK: Folders for coding agents

    /// A coding agent (Claude Code Cody, Codex Ada) can work in a folder on
    /// this Mac: the coding tool then runs here, in that folder, started by
    /// the VM tool (vm/Sources/agentos-vm/CodingRuns.swift). Which folders is
    /// the person's choice and nobody else's, so in this window the only way
    /// one gets on the list is its own Finder dialog. (A browser that came in
    /// by the remote entrance, with its password, picks one through the VM
    /// tool instead: vm/Sources/agentos-vm/MacFolders.swift.) The list is a
    /// file in the app's folder, which nothing inside the VM can reach, and
    /// the VM tool reads it before every run.
    ///
    /// The page asks three things: "read"; "choose", which opens the dialog
    /// for one agent; and "remove". Every one is answered with an
    /// `agent-os:mac-coding-folders` event that carries every agent's folders,
    /// and after a choice the agent and folder that were chosen.
    private var codingFoldersFile: URL { app.home.appendingPathComponent("coding-folders.json") }

    private func codingFolders(_ action: String, _ asked: [String: Any]) {
        let agent = (asked["agent"] as? String).flatMap { CodingPolicy.agentName($0) }
        switch action {
        case "choose":
            guard let agent, let window else { return tellCodingFolders() }
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.allowsMultipleSelection = false
            panel.canCreateDirectories = true
            // The page's words, in the person's language.
            if let message = asked["message"] as? String { panel.message = String(message.prefix(300)) }
            if let prompt = asked["prompt"] as? String { panel.prompt = String(prompt.prefix(40)) }
            panel.beginSheetModal(for: window) { [weak self] result in
                guard let self else { return }
                guard result == .OK, let url = panel.url else { return self.tellCodingFolders() }
                let folder = CodingPolicy.canonical(url.path)
                if CodingPolicy.tooWide(folder, home: NSHomeDirectory()) {
                    self.alert(
                        (asked["tooWideTitle"] as? String).map { String($0.prefix(120)) } ?? "Choose a project folder",
                        (asked["tooWideText"] as? String).map { String($0.prefix(400)) }
                            ?? "An agent working in this folder could reach every file you have. Choose the folder of one project.")
                    return self.tellCodingFolders()
                }
                self.saveCodingFolders { $0[agent] = CodingPolicy.adding(folder, to: $0[agent] ?? []) }
                self.tellCodingFolders(chosen: (agent, folder))
            }
        case "remove":
            guard let agent, let path = asked["path"] as? String else { return tellCodingFolders() }
            saveCodingFolders { $0[agent] = ($0[agent] ?? []).filter { $0 != path } }
            tellCodingFolders()
        default:
            tellCodingFolders()
        }
    }

    /// Saved with the VM tool's lock (CodingPolicy.changeApproved): a browser
    /// that came in by the remote entrance changes the same list.
    private func saveCodingFolders(_ change: (inout [String: [String]]) -> Void) {
        do {
            try CodingPolicy.changeApproved(codingFoldersFile, change)
        } catch {
            NSLog("Agent OS: the folders for coding agents were not saved: %@", String(describing: error))
        }
    }

    private func tellCodingFolders(chosen: (agent: String, folder: String)? = nil) {
        var detail: [String: Any] = ["agents": CodingPolicy.readApproved(codingFoldersFile)]
        if let chosen { detail["chosen"] = ["agent": chosen.agent, "folder": chosen.folder] }
        tellPage("agent-os:mac-coding-folders", detail)
    }

    // MARK: What macOS allows

    /// The microphone, this Mac's sound and notifications: what the person
    /// has let the app use. The page shows it (Settings, Overview) and asks
    /// three things: "read"; "ask", which has macOS put its question; and
    /// "open", which opens System Settings on the list where the answer is
    /// changed. Every one is answered with an `agent-os:mac-permissions` event
    /// that carries all three.
    private func permissions(_ action: String, for what: String?) {
        switch (action, what) {
        case ("ask", "microphone"):
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
                DispatchQueue.main.async { self?.tellPermissions() }
            }
        case ("ask", "systemAudio"):
            let asked = SystemAudioPermission.ask { [weak self] in
                DispatchQueue.main.async { self?.tellPermissions() }
            }
            // It cannot be asked from here: the list is where it is turned on.
            if !asked { openPrivacyList("Privacy_AudioCapture") }
        case ("ask", "notifications"):
            app.inboxNotifications.ask { [weak self] _ in self?.tellPermissions() }
        case ("open", "microphone"): openPrivacyList("Privacy_Microphone")
        case ("open", "systemAudio"): openPrivacyList("Privacy_AudioCapture")
        case ("open", "notifications"): openNotificationSettings()
        default: break
        }
        tellPermissions()
    }

    private func microphonePermission() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return "allowed"
        case .denied, .restricted: return "refused"
        case .notDetermined: return "unasked"
        @unknown default: return "unknown"
        }
    }

    func tellPermissions() {
        // macOS says whether notifications are allowed only by calling back.
        app.inboxNotifications.state { [weak self] notifications in
            guard let self else { return }
            self.tellPage(
                "agent-os:mac-permissions",
                [
                    "microphone": self.microphonePermission(), "systemAudio": SystemAudioPermission.state(),
                    "notifications": notifications,
                ])
        }
    }

    private func openPrivacyList(_ list: String) {
        guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(list)") else { return }
        NSWorkspace.shared.open(url)
    }

    /// System Settings → Notifications, on this app.
    private func openNotificationSettings() {
        let id = Bundle.main.bundleIdentifier.map { "?id=\($0)" } ?? ""
        guard let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension\(id)")
        else { return }
        NSWorkspace.shared.open(url)
    }

    // MARK: The Inbox's notifications

    /// The page shows that copy's web app, and the copy is up: it can answer
    /// what is unread, and open a notification (Notifications.swift).
    func showsApp(of copy: Place) -> Bool {
        !ended && places.page(webView?.url) == copy && isUp(copy)
    }

    /// Asks the page what is unread in its Inbox. It answers with
    /// `{ notifications: { … } }`; a page that is not the web app's, or one
    /// from before it could, says nothing.
    func askInbox() {
        guard let view = webView, let copy = places.page(view.url), showsApp(of: copy) else { return }
        tellPage("agent-os:mac-notifications", ["do": "check"])
    }

    /// Fires an event on the page's `window`, with `detail` as its detail.
    func tellPage(_ event: String, _ detail: [String: Any]) {
        guard !ended, let view = webView, let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8)
        else { return }
        view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(event)', { detail: \(json) }))")
    }

    /// A browser on this Mac that can record one tab's sound: Chrome, or Edge.
    private func chromiumBrowser() -> (name: String, at: URL)? {
        for (id, name) in [("com.google.Chrome", "Google Chrome"), ("com.microsoft.edgemac", "Microsoft Edge")] {
            if let at = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) { return (name, at) }
        }
        return nil
    }

    /// Opens a page of the app itself in that browser, where the meeting
    /// recorder can take the sound of one tab. Only an address of the copy
    /// that asked: the page is not given a way to open anything else there.
    private func openInChromium(_ address: String, from: Place) {
        guard let url = URL(string: address), places.page(url) == from, let browser = chromiumBrowser()
        else { return }
        NSWorkspace.shared.open([url], withApplicationAt: browser.at, configuration: NSWorkspace.OpenConfiguration())
    }

    /// A new page has no recorder: what the old one asked for ends with it.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === self.webView {
            committedPlace = webView.url.flatMap { places.window($0) }
            app.pageEnded(in: self)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === self.webView { app.pageEnded(in: self) }
    }

    /// Moves the window with the mouse, from the press the page has just told
    /// of. Not if the button is up again by now: that was a click.
    private func moveWindow() {
        guard let window, let press = app.lastPress, press.window === window, NSEvent.pressedMouseButtons & 1 == 1
        else { return }
        window.performDrag(with: press)
    }

    /// What a double click on a title bar does on this Mac (System Settings,
    /// Desktop & Dock).
    private func titleBarDoubleClick() {
        guard let window else { return }
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "None": break
        case "Minimize": window.performMiniaturize(nil)
        default: window.performZoom(nil)
        }
    }

    /// Full screen has no window buttons, so no strip and no room left for them.
    func windowWillEnterFullScreen(_ notification: Notification) {
        fullScreen = true
        layOutTop()
        giveWindowScript()
    }

    func windowWillExitFullScreen(_ notification: Notification) {
        fullScreen = false
        layOutTop()
        giveWindowScript()
    }

    /// The window in the page's colour, with light or dark buttons to suit it.
    /// The strip above a page that does not draw the top is the window showing
    /// through. Without this it follows the Mac's appearance and the page does
    /// not: a Mac in dark mode showed a black strip over a white page, and the
    /// page can be dark on a light Mac (Settings → Account → Theme).
    private func paintWindow(red: Int, green: Int, blue: Int) {
        guard let window else { return }
        let rgb = [red, green, blue].map { min(max($0, 0), 255) }
        let parts = rgb.map { CGFloat($0) / 255 }
        window.backgroundColor = NSColor(srgbRed: parts[0], green: parts[1], blue: parts[2], alpha: 1)
        let brightness = 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]
        window.appearance = NSAppearance(named: brightness < 0.5 ? .darkAqua : .aqua)
        UserDefaults.standard.set(rgb, forKey: "AgentOSWindowColour")
    }

    /// The page's System theme asks whether macOS is light or dark, and a web
    /// view answers with its own appearance, which it takes from the window.
    /// `paintWindow` sets the window's to suit the page, so left alone the
    /// page would only ever hear back what it already is: a light page on a
    /// Mac turned dark would stay light. So the web view keeps the Mac's own.
    private func followMacAppearance(_ view: WKWebView) {
        let pin = { (app: NSApplication) in
            let dark = app.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        }
        pin(NSApp)
        appearanceWatch = NSApp.observe(\.effectiveAppearance) { app, _ in
            DispatchQueue.main.async { pin(app) }
        }
    }

    /// Reads the page's background once it has loaded. Drawn on a canvas and
    /// read back, because the page states its colours as `oklch(…)`, which
    /// only the browser can turn into red, green and blue.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView else { return }
        let script = """
            (function () {
              var canvas = document.createElement("canvas");
              canvas.width = canvas.height = 1;
              var pen = canvas.getContext("2d");
              pen.fillStyle = "#fff";
              pen.fillRect(0, 0, 1, 1);
              pen.fillStyle = getComputedStyle(document.body).backgroundColor;
              pen.fillRect(0, 0, 1, 1);
              var dot = pen.getImageData(0, 0, 1, 1).data;
              return [dot[0], dot[1], dot[2]];
            })()
            """
        webView.evaluateJavaScript(script) { [weak self] answer, _ in
            guard let colour = answer as? [NSNumber], colour.count == 3 else { return }
            self?.paintWindow(red: colour[0].intValue, green: colour[1].intValue, blue: colour[2].intValue)
        }
    }

    @objc func goBack() {
        webView?.goBack()
    }

    @objc func goForward() {
        webView?.goForward()
    }

    @objc func reloadPage() {
        webView?.reload()
    }

    /// Closing the only window leaves Agent OS running in the menu bar, with
    /// its page as it was. One of several is closed for good, unless its page
    /// records a meeting: that one is only hidden, and goes on recording.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard app.mayEnd(self), !pageIsRecording() else {
            sender.orderOut(nil)
            return false
        }
        end()
        return true
    }

    /// Closed for good: its page ends, and the app forgets the window. A
    /// file it is still saving is saved to the end first.
    private func end() {
        ended = true
        app.pageEnded(in: self)
        historyWatch = []
        appearanceWatch = nil
        window?.delegate = nil
        // Another window may take this one's place, and its frame's name.
        window?.setFrameAutosaveName("")
        if let view = webView {
            view.navigationDelegate = nil
            view.uiDelegate = nil
            // The page's handlers hold this window: without them it can go.
            let scripts = view.configuration.userContentController
            scripts.removeAllUserScripts()
            scripts.removeAllScriptMessageHandlers()
            view.stopLoading()
            view.load(URLRequest(url: blankPage))
        }
        popupRelays = []
        app.ended(self, savingFiles: !downloadTargets.isEmpty)
    }

    // MARK: Web view

    /// A link that wants a new window (sign-in pages, outside links) opens in the default browser.
    ///
    /// A window opened blank, to be sent somewhere once the page knows where
    /// (the reconnect button opens it before asking the web app for the
    /// sign-in address, so the browser does not block it), gets a hidden stand-in
    /// that forwards its first real address. Before, `about:blank` counted as
    /// one of the app's own addresses: it was loaded over the app itself, and the
    /// page, given no window, said to allow pop-ups.
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url, !isBlank(url) else {
            let relay = WKWebView(frame: .zero, configuration: configuration)
            relay.navigationDelegate = self
            relay.uiDelegate = self
            popupRelays.append(relay)
            return relay
        }
        follow(navigationAction.request)
        return nil
    }

    /// A new window the page opened, given its address: the window itself
    /// shows it when it is the copy on screen, the other copy's own window
    /// when it is that copy, and the Mac's own browser anything else.
    private func follow(_ request: URLRequest) {
        guard let url = request.url else { return }
        // A page the page made itself (a file it built, `blob:` or `data:`)
        // has no address of its own: it is shown here, as before.
        if ["blob", "data"].contains(url.scheme ?? "") {
            self.webView?.load(request)
            return
        }
        switch places.window(url) {
        case place?: self.webView?.load(request)
        case let other?: app.show(other, at: url)
        case nil: NSWorkspace.shared.open(url)
        }
    }

    /// The page closed a window it opened blank (its request failed).
    func webViewDidClose(_ webView: WKWebView) {
        popupRelays.removeAll { $0 === webView }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if navigationAction.request.url == StartProgress.retryURL {
            decisionHandler(.cancel)
            guard webView === self.webView, webView.url == blankPage, place == .mac,
                  navigationAction.sourceFrame.isMainFrame, navigationAction.targetFrame?.isMainFrame == true,
                  navigationAction.navigationType == .formSubmitted else { return }
            switch app.state {
            case .failed, .stopped: app.startAgain()
            default: break
            }
            return
        }
        // A blank window's first real address goes where a new window's would.
        if popupRelays.contains(where: { $0 === webView }) {
            guard let url = navigationAction.request.url, !isBlank(url) else {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
            popupRelays.removeAll { $0 === webView }
            follow(navigationAction.request)
            return
        }
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if mainFrame, let url = navigationAction.request.url, ["http", "https"].contains(url.scheme ?? "") {
            switch places.window(url) {
            case place?:
                break
            case let other?:
                // A link from one copy to the other: that copy's own window
                // shows it (a new one if there is none). This one stays.
                decisionHandler(.cancel)
                app.show(other, at: url)
                return
            case nil:
                // Anything else leaves the window, however the page went there
                // (a click, a redirect, a script): a program on this Mac (an
                // agent's dev server) or a site, in the Mac's own browser. The
                // window stays where it is.
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }
        // Any other kind of link the person clicked (mail, a phone number) is for the Mac too.
        if navigationAction.navigationType == .linkActivated, mainFrame, let url = navigationAction.request.url,
           !["http", "https", "about", "blob", "data"].contains(url.scheme ?? "")
        {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        decisionHandler(navigationResponse.canShowMIMEType && !isAttachment(navigationResponse.response) ? .allow : .download)
    }

    /// A response the server marks as a file to save (the Download button's
    /// `Content-Disposition: attachment`). Before, a picture, a PDF or a text
    /// file sent that way was shown in place of the app's page, because the
    /// window can show those, and the page was gone.
    private func isAttachment(_ response: URLResponse) -> Bool {
        guard let http = response as? HTTPURLResponse,
              let disposition = http.value(forHTTPHeaderField: "Content-Disposition") else { return false }
        return disposition.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("attachment")
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    /// Downloads go to the Downloads folder, with a number added if the name is taken.
    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        var target = folder.appendingPathComponent(suggestedFilename)
        let base = target.deletingPathExtension().lastPathComponent
        let ext = target.pathExtension
        var n = 1
        while FileManager.default.fileExists(atPath: target.path) {
            n += 1
            target = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
        }
        downloadCount += 1
        let id = String(downloadCount)
        downloadTargets[ObjectIdentifier(download)] = (id, target)
        completionHandler(target)
        tellDownload(id, target, "started")
    }

    /// A saved file makes the Downloads stack in the Dock bounce, as Safari's
    /// do, and the page says so with the file's name (a toast with "Show in
    /// Finder"): before, nothing in the window showed that the file had arrived.
    func downloadDidFinish(_ download: WKDownload) {
        guard let started = downloadTargets.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let (id, target) = started
        DistributedNotificationCenter.default().post(
            name: Notification.Name("com.apple.DownloadFileFinished"), object: target.resolvingSymlinksInPath().path
        )
        savedDownloads[id] = target
        tellDownload(id, target, "saved")
        if ended, downloadTargets.isEmpty { app.savedAll(self) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let started = downloadTargets.removeValue(forKey: ObjectIdentifier(download))
        if ended, downloadTargets.isEmpty { app.savedAll(self) }
        let target = started?.target
        if let started { tellDownload(started.id, started.target, "failed") }
        if let target { try? FileManager.default.removeItem(at: target) }
        let failure = error as NSError
        // Not a failure: a download stopped on purpose.
        if failure.domain == NSURLErrorDomain, failure.code == NSURLErrorCancelled { return }
        alert("The file could not be downloaded", target.map { "\($0.lastPathComponent): \(error.localizedDescription)" }
            ?? error.localizedDescription)
    }

    /// Tells the page how a download goes: "started", "saved" or "failed", with
    /// the name the file has in the Downloads folder. A page with no
    /// `data-mac-downloads` listener (an older cloud) hears nothing, and the
    /// Dock and the failure alert still say it.
    private func tellDownload(_ id: String, _ target: URL, _ state: String) {
        tellPage("agent-os:mac-download", ["id": id, "name": target.lastPathComponent, "state": state])
    }

    /// Shows a file this window saved in Finder, selected. The page names it
    /// by the number it was told, so it can show no other file. A file moved
    /// or deleted since: the Downloads folder instead.
    private func showDownload(_ id: String) {
        guard let file = savedDownloads[id] else { return }
        if FileManager.default.fileExists(atPath: file.path) {
            NSWorkspace.shared.activateFileViewerSelecting([file])
        } else {
            NSWorkspace.shared.open(file.deletingLastPathComponent())
        }
    }

    /// A page could not be opened. This Mac's web app is not there yet (still
    /// starting, or stopped): try again shortly. The cloud cannot be reached:
    /// show this Mac's copy instead (`cloudUnreachable`).
    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
    ) {
        guard webView === self.webView else { return }
        let failure = error as NSError
        // Not failures: a load the window stopped itself (one it sent to the
        // Mac's browser, or one a newer load replaced).
        if failure.domain == NSURLErrorDomain, failure.code == NSURLErrorCancelled { return }
        if failure.domain == "WebKitErrorDomain", failure.code == 102 { return }
        if place == .cloud {
            if isUnreachable(failure) { cloudUnreachable(failure) }
            return
        }
        guard case .running = app.state else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self, self.place == .mac, let view = self.webView, view.url == nil || !view.isLoading else { return }
            view.load(URLRequest(url: appURL))
        }
    }

    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.begin { result in completionHandler(result == .OK ? panel.urls : nil) }
    }

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let box = NSAlert()
        box.messageText = message
        box.addButton(withTitle: "OK")
        box.runModal()
        completionHandler()
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
    ) {
        let box = NSAlert()
        box.messageText = message
        box.addButton(withTitle: "OK")
        box.addButton(withTitle: "Cancel")
        completionHandler(box.runModal() == .alertFirstButtonReturn)
    }

    /// A page asks for the microphone or the camera. The web app's own page
    /// gets the microphone (recording a meeting, dictating, a voice call)
    /// without WebKit's question, "Allow 127.0.0.1 to use your microphone?",
    /// which it would put again at every launch. macOS has asked the person
    /// about Agent OS itself, once, and System Settings → Privacy & Security →
    /// Microphone is where that answer is changed.
    ///
    /// Nothing else gets it: a sign-in window, a frame inside the web app (a
    /// Project's dashboard is a page an agent wrote), or any request for the
    /// camera, which the web app never makes.
    func webView(
        _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        let ours = webView === self.webView && frame.isMainFrame
            && places.page(scheme: origin.protocol, host: origin.host, port: origin.port) != nil
        decisionHandler(ours && type == .microphone ? .grant : .deny)
    }

    /// A window opened with no address yet: `window.open("about:blank")` or `window.open("")`.
    private func isBlank(_ url: URL) -> Bool {
        url.absoluteString.isEmpty || url.scheme == "about"
    }

    private func alert(_ title: String, _ text: String) {
        app.alert(title, text)
    }
}
