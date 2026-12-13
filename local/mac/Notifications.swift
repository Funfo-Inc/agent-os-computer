// The Inbox's notifications as macOS notifications, and its unread count on
// the Dock icon.
//
// The app keeps the clock. Every half minute it asks each window's page what
// is unread in its Inbox: WebKit suspends the page of a window nobody can see
// (closed to the menu bar, behind others, the screen locked), so its own
// timers stop, but being asked wakes it for a few seconds, enough to answer.
// A page that started loading unseen may not finish until the window is seen
// (docs/inbox.md, "Notifications on the Mac"). The page answers with its newest unread few, worded in the person's language
// (`useMacNotifications` in the web app), and the app decides which are new
// (`InboxWatch`): a banner for each, or one that says how many when several
// came at once (the Mac woke up, say; InboxWatch.swift). A click opens that notification in the
// window it came from.
//
// What was unread before the app looked is never announced: the first answer
// from an Inbox only sets where "new" starts. Nothing is announced about an
// Inbox the person is looking at (the window in front, with the app active):
// the page shows it already. And nothing comes while the app is quit.

import Cocoa
import UserNotifications

final class InboxNotifications: NSObject, UNUserNotificationCenterDelegate {
    private unowned let app: AppDelegate
    private let center = UNUserNotificationCenter.current()
    /// Each Inbox the windows have reported, by `place:scope` (the copy, and
    /// the agent computer's slug).
    private var watches: [String: InboxWatch] = [:]
    /// What each window's page said last: which Inbox, how many unread, and when.
    private var said: [ObjectIdentifier: (key: String, unread: Int, when: Date)] = [:]
    private var timer: Timer?
    /// How often the pages are asked.
    static let every: TimeInterval = 30

    init(app: AppDelegate) {
        self.app = app
        super.init()
    }

    /// Before the app has finished launching: a click on a banner that opens
    /// the app is handed to the delegate there is by then.
    func start() {
        center.delegate = self
        let timer = Timer(timeInterval: Self.every, repeats: true) { [weak self] _ in self?.askAll() }
        timer.tolerance = 5
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        // After sleep: the network takes a moment to come back.
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(woke), name: NSWorkspace.didWakeNotification, object: nil)
    }

    @objc private func woke() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in self?.askAll() }
    }

    /// Asks every window's page what is unread. A page that is not the web
    /// app (this Mac's copy while it starts, a sign-in page) does not answer.
    func askAll() {
        for window in app.allWindows { window.askInbox() }
        showBadge()
    }

    /// A window closed for good: its Inbox no longer counts on the Dock.
    func ended(_ window: AppWindow) {
        said[ObjectIdentifier(window)] = nil
        showBadge()
    }

    /// The Inbox a window's page reported last, `place:scope`.
    func inbox(of window: AppWindow) -> String? {
        said[ObjectIdentifier(window)]?.key
    }

    // MARK: What a page says

    /// `{ notifications: { scope, name, unread, now, inbox, several, items } }`
    /// from a page of `place` in `window`.
    func heard(_ report: [String: Any], from window: AppWindow, place: Place) {
        guard let scope = report["scope"] as? String, scope.count <= 200 else { return }
        let key = "\(place.rawValue):\(scope)"
        let unread = max(0, (report["unread"] as? NSNumber)?.intValue ?? 0)
        let now = (report["now"] as? NSNumber)?.doubleValue ?? Date().timeIntervalSince1970 * 1000
        let notes = ((report["items"] as? [[String: Any]]) ?? []).prefix(20).compactMap(InboxNote.init(said:))
        said[ObjectIdentifier(window)] = (key, unread, Date())
        var watch = watches[key] ?? InboxWatch()
        let (fresh, count) = watch.take(Array(notes), unread: unread, now: now)
        watches[key] = watch
        showBadge()
        if unread == 0 { forgetDelivered(in: key) }

        let banners = InboxBanner.plan(fresh: fresh, count: count)
        guard !banners.isEmpty, !lookingAt(key) else { return }
        let inboxPath = (report["inbox"] as? String).flatMap { InboxNote.isAppPath($0) ? $0 : nil }
        let several = (report["several"] as? String).flatMap { $0.contains("{count}") ? String($0.prefix(120)) : nil }
            ?? "{count} new notifications"
        // Which agent computer, only when there is more than one to tell apart.
        let name = (report["name"] as? String).map { String($0.prefix(80)) }
        let named = Set(said.values.map(\.key)).count > 1 ? name : nil
        whenAllowed { [weak self] in
            // One sound for the lot: three at once ring once.
            for (index, banner) in banners.enumerated() {
                self?.post(banner, key: key, place: place, inbox: inboxPath, several: several, name: named,
                           sound: index == 0)
            }
        }
    }

    /// The person has this Inbox in front of them: the app is active and its
    /// window with the keyboard shows it.
    private func lookingAt(_ key: String) -> Bool {
        guard NSApp.isActive, let front = app.frontWindow else { return false }
        return inbox(of: front) == key
    }

    // MARK: Banners

    private func post(
        _ banner: InboxBanner, key: String, place: Place, inbox: String?, several: String, name: String?, sound: Bool
    ) {
        let content = UNMutableNotificationContent()
        content.threadIdentifier = key
        if sound { content.sound = .default }
        if let name, !name.isEmpty { content.subtitle = name }
        let identifier: String
        switch banner {
        case .one(let note):
            content.title = note.title
            content.body = note.body
            content.userInfo = ["place": place.rawValue, "inbox": key, "path": note.path, "id": note.id]
            identifier = "\(key)|\(note.id)"
        case .several(let count):
            content.title = several.replacingOccurrences(of: "{count}", with: "\(count)")
            var info: [String: Any] = ["place": place.rawValue, "inbox": key]
            if let inbox { info["path"] = inbox }
            content.userInfo = info
            identifier = "\(key)|several|\(UUID().uuidString)"
        }
        center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil)) { error in
            if let error { NSLog("Agent OS: a notification was not shown: %@", String(describing: error)) }
        }
    }

    /// Runs `then` once macOS lets the app show notifications. The first
    /// time, that is when macOS asks the person: when there is one to show,
    /// not at launch. After a refusal nothing is shown (the Dock count stays).
    private func whenAllowed(_ then: @escaping () -> Void) {
        center.getNotificationSettings { [weak self] settings in
            DispatchQueue.main.async {
                guard let self else { return }
                switch settings.authorizationStatus {
                case .notDetermined:
                    self.ask { allowed in if allowed { then() } }
                case .denied:
                    break
                default:
                    then()
                }
            }
        }
    }

    /// Has macOS ask the person, once. `done` on the main thread.
    func ask(_ done: @escaping (Bool) -> Void = { _ in }) {
        center.requestAuthorization(options: [.alert, .sound, .badge]) { allowed, error in
            if let error { NSLog("Agent OS: notifications were not allowed: %@", String(describing: error)) }
            DispatchQueue.main.async { done(allowed) }
        }
    }

    /// What macOS lets the app do, as Settings → Overview shows it
    /// (`AppWindow.tellPermissions`): allowed, refused or unasked.
    func state(_ done: @escaping (String) -> Void) {
        center.getNotificationSettings { settings in
            let state: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral: state = "allowed"
            case .denied: state = "refused"
            case .notDetermined: state = "unasked"
            @unknown default: state = "unknown"
            }
            DispatchQueue.main.async { done(state) }
        }
    }

    /// Everything read: its banners leave Notification Center too.
    private func forgetDelivered(in key: String) {
        center.getDeliveredNotifications { [weak self] delivered in
            let ids = delivered.filter { $0.request.content.threadIdentifier == key }.map(\.request.identifier)
            guard !ids.isEmpty else { return }
            self?.center.removeDeliveredNotifications(withIdentifiers: ids)
        }
    }

    // MARK: The Dock

    /// How many are unread, on the Dock icon: each Inbox once (two windows
    /// on one agent computer count it once), from windows that answered
    /// lately. One that stopped answering (its page went away) drops out.
    private func showBadge() {
        let lately = Date().addingTimeInterval(-3 * Self.every)
        var counts: [String: Int] = [:]
        for entry in said.values where entry.when > lately { counts[entry.key] = entry.unread }
        let total = counts.values.reduce(0, +)
        let label = total == 0 ? nil : total > 99 ? "99+" : "\(total)"
        if NSApp.dockTile.badgeLabel != label { NSApp.dockTile.badgeLabel = label }
    }

    // MARK: A click

    /// Shown while the app is active too: the app only posts one about an
    /// Inbox the person is not looking at (`lookingAt`).
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    /// The banner was clicked: the window on that Inbox comes to the front
    /// and opens it.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        let action = response.actionIdentifier
        DispatchQueue.main.async { [weak self] in
            defer { completionHandler() }
            guard let self, action == UNNotificationDefaultActionIdentifier,
                  let name = info["place"] as? String, let place = Place(rawValue: name)
            else { return }
            let path = (info["path"] as? String).flatMap { InboxNote.isAppPath($0) ? $0 : nil }
            self.open(place, inbox: info["inbox"] as? String, path: path, id: info["id"] as? String)
        }
    }

    /// A window whose page is on that Inbox opens it itself, without
    /// loading the app again (and marks it read, as a click on its row
    /// does). Without one, a window on that copy loads its page.
    private func open(_ place: Place, inbox key: String?, path: String?, id: String?) {
        let onIt = app.allWindows.first { key != nil && inbox(of: $0) == key && $0.showsApp(of: place) }
        if let window = onIt ?? app.window(on: place, forPage: true).flatMap({ $0.showsApp(of: place) ? $0 : nil }) {
            window.bringForward(on: place)
            guard let path else { return }
            var detail: [String: Any] = ["do": "open", "path": path]
            if let id { detail["id"] = id }
            window.tellPage("agent-os:mac-notifications", detail)
            return
        }
        let address = path.flatMap { URL(string: $0, relativeTo: places.address(of: place))?.absoluteURL }
            .flatMap { places.page($0) == place ? $0 : nil }
        app.show(place, at: address)
    }
}
