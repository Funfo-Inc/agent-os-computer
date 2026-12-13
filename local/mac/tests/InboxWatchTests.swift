import Foundation

/// Run with the Mac shell's sources: swiftc local/mac/InboxWatch.swift
/// local/mac/tests/InboxWatchTests.swift -o /tmp/check-inbox-watch && /tmp/check-inbox-watch
@main
enum InboxWatchTests {
    static func note(_ id: String, at: Double) -> InboxNote {
        InboxNote(id: id, at: at, title: "Title \(id)", body: "", path: "/acme/inbox/notifications?n=\(id)")
    }

    static func main() {
        // The first answer announces nothing: what is unread was there before the app looked.
        var watch = InboxWatch()
        var result = watch.take([note("b", at: 200), note("a", at: 100)], unread: 2, now: 300)
        precondition(result.fresh.isEmpty && result.count == 0)
        precondition(watch.floor == 300)

        // One made after that is new, once.
        result = watch.take([note("c", at: 350), note("b", at: 200), note("a", at: 100)], unread: 3, now: 400)
        precondition(result.fresh.map(\.id) == ["c"] && result.count == 1)
        result = watch.take([note("c", at: 350), note("b", at: 200), note("a", at: 100)], unread: 3, now: 430)
        precondition(result.fresh.isEmpty)

        // Reading newer ones shows older unread ones again: they are not new.
        result = watch.take([note("a", at: 100)], unread: 1, now: 460)
        precondition(result.fresh.isEmpty)

        // Newest first, and several at once say how many.
        result = watch.take([note("e", at: 500), note("d", at: 480), note("a", at: 100)], unread: 3, now: 520)
        precondition(result.fresh.map(\.id) == ["e", "d"] && result.count == 2)

        // Every one reported is new: more came than the page reported.
        var many = InboxWatch()
        _ = many.take([], unread: 0, now: 1000)
        let ten = (1...10).map { note("n\($0)", at: 1000 + Double($0)) }.reversed()
        result = many.take(Array(ten), unread: 14, now: 1100)
        precondition(result.fresh.count == 10 && result.count == 14)

        // A first answer with nothing unread starts at the server's clock: an
        // old notification that shows up later (signed in afterwards) is not new.
        var empty = InboxWatch()
        _ = empty.take([], unread: 0, now: 5000)
        result = empty.take([note("old", at: 10)], unread: 1, now: 5030)
        precondition(result.fresh.isEmpty)

        // Up to three get a banner each; past that, one that says how many.
        let three = [note("x", at: 3), note("y", at: 2), note("z", at: 1)]
        precondition(InboxBanner.plan(fresh: three, count: 3) == three.map { .one($0) })
        precondition(InboxBanner.plan(fresh: three, count: 8) == [.several(8)])
        precondition(InboxBanner.plan(fresh: [], count: 0).isEmpty)

        // What a page says is cut to size, and a path stays on the page's own copy.
        precondition(InboxNote.isAppPath("/acme/inbox/notifications?n=1"))
        precondition(!InboxNote.isAppPath("//evil.example/x"))
        precondition(!InboxNote.isAppPath("https://evil.example/"))
        precondition(!InboxNote.isAppPath("javascript:alert(1)"))
        precondition(!InboxNote.isAppPath("/\\evil.example"))
        precondition(!InboxNote.isAppPath("/a\nb"))
        precondition(InboxNote(said: ["id": "1", "at": 1, "title": "Hi", "path": "//x"]) == nil)
        precondition(InboxNote(said: ["id": "1", "at": 1, "title": "", "path": "/x"]) == nil)
        let long = InboxNote(said: ["id": "1", "at": NSNumber(value: 1), "title": String(repeating: "t", count: 500),
                                    "body": String(repeating: "b", count: 900), "path": "/x"])
        precondition(long?.title.count == 200 && long?.body.count == 400)

        print("InboxWatchTests: all passed")
    }
}
