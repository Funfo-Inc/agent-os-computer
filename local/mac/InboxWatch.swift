// What is new in the Inbox, check after check: the plain rules behind the
// app's notifications (Notifications.swift), with nothing of AppKit, so they
// are tested on their own (tests/InboxWatchTests.swift).

import Foundation

/// One unread notification as a page reports it.
struct InboxNote: Equatable {
    let id: String
    /// When it was made, by the server's clock: milliseconds since 1970.
    let at: Double
    let title: String
    let body: String
    /// The page of the web app that opens it, from the web app's root:
    /// `/acme/inbox/notifications?n=…`.
    let path: String

    init(id: String, at: Double, title: String, body: String, path: String) {
        self.id = id
        self.at = at
        self.title = title
        self.body = body
        self.path = path
    }

    /// From what a page said, or nil when it is not that. A page is the web
    /// app's own (only its origin is heard), but what it says is still cut to
    /// size, and a path must stay on that page's own copy.
    init?(said: [String: Any]) {
        guard let id = said["id"] as? String, !id.isEmpty, id.count <= 100,
              let at = (said["at"] as? NSNumber)?.doubleValue, at.isFinite,
              let title = said["title"] as? String, !title.isEmpty,
              let path = said["path"] as? String, InboxNote.isAppPath(path)
        else { return nil }
        self.init(
            id: id, at: at, title: String(title.prefix(200)),
            body: String(((said["body"] as? String) ?? "").prefix(400)), path: path)
    }

    /// A page of the web app the window shows: a path from its root, never
    /// another site (`//elsewhere`) or a scheme.
    static func isAppPath(_ path: String) -> Bool {
        path.hasPrefix("/") && !path.hasPrefix("//") && !path.contains("\\") && path.count <= 2000
            && !path.contains(where: { $0.isNewline })
    }
}

/// What is new in one Inbox (one agent computer, on this Mac or in the
/// cloud), check after check. Plain rules, so they are tested on their own
/// (tests/InboxWatchTests.swift).
struct InboxWatch {
    /// Nothing made at or before this is new: when watching began, then the
    /// newest the page has reported. Unset until the first answer.
    private(set) var floor: Double?
    /// The ones announced already, so a second window on the same Inbox, or
    /// a slow answer, never announces one twice.
    private(set) var shown: [String] = []
    /// How many were unread at the last answer.
    private(set) var unread = 0

    static let remembered = 200

    /// The notifications in `notes` that are new since the last answer,
    /// newest first, and how many came in all: more than the page reported
    /// when every one it reported is new. `now`: the server's clock when the
    /// page asked it.
    mutating func take(_ notes: [InboxNote], unread total: Int, now: Double) -> (fresh: [InboxNote], count: Int) {
        defer { unread = max(0, total) }
        let newest = notes.map(\.at).max()
        guard let floor else {
            // The first answer: what is unread now was there before the app looked.
            self.floor = max(now, newest ?? now)
            shown = Array(notes.map(\.id).suffix(Self.remembered))
            return ([], 0)
        }
        let fresh = notes.filter { $0.at > floor && !shown.contains($0.id) }.sorted { $0.at > $1.at }
        // Anything made before the newest one reported, and not reported, was
        // pushed out by newer ones: the count below stands for it.
        self.floor = max(floor, newest ?? floor)
        shown = Array((shown + fresh.map(\.id)).suffix(Self.remembered))
        let everyOne = !fresh.isEmpty && fresh.count == notes.count
        return (fresh, everyOne ? max(fresh.count, total - unread) : fresh.count)
    }
}

/// What one answer is announced as.
enum InboxBanner: Equatable {
    /// One notification, in the words the Inbox row has.
    case one(InboxNote)
    /// Several at once: how many, and the Inbox opens on its list.
    case several(Int)

    /// A banner each for up to `most`; one that says how many past that.
    static func plan(fresh: [InboxNote], count: Int, most: Int = 3) -> [InboxBanner] {
        guard !fresh.isEmpty else { return [] }
        let count = max(count, fresh.count)
        return count <= most ? fresh.map { .one($0) } : [.several(count)]
    }
}
