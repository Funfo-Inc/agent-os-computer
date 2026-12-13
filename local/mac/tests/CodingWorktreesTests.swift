import Foundation

/// Run with the sources it reads:
/// swiftc -swift-version 5 local/mac/vm/Sources/agentos-vm/{CodingPolicy,CodingWorktrees}.swift \
///   local/mac/tests/CodingWorktreesTests.swift -o /tmp/coding-worktrees && /tmp/coding-worktrees
///
/// Real git worktrees in a temporary folder: which names a run may start in,
/// what is refused before anything starts, and what the chat list is told.
@main
enum CodingWorktreesTests {
    static func main() throws {
        names()
        bounds()
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("agent-os-worktrees-\(getpid())")
        defer { try? FileManager.default.removeItem(at: base) }
        try worktrees(in: base)
        print("coding worktrees: ok")
    }

    /// A name, never a path.
    static func names() {
        for good in ["repo-feature", "a", "acme-app-mac-size-copy", "x.y_z", "Repo2", String(repeating: "a", count: 100)] {
            precondition(CodingWorktrees.isName(good), good)
        }
        for bad in [
            "", ".", "..", "-x", ".hidden", "_x", "a/b", "../x", "/abs", "a b", "a\nb", "ä", "a\\b", "~x",
            String(repeating: "a", count: 101),
        ] {
            precondition(!CodingWorktrees.isName(bad), bad)
            precondition(CodingWorktrees.resolve(bad, of: "/nowhere") == .invalid, bad)
            precondition(CodingWorktrees.refusal(.invalid, name: bad)?.code == "worktree_invalid")
        }
    }

    /// At most `keptPerChat` worktrees for a chat and `keptChats` chats, newest kept.
    static func bounds() {
        let chat = "33333333-3333-4333-8333-333333333333"
        let many = (0..<10).map { CodingWorktrees.Launch(agent: "cody", chat: chat, folder: "/f", worktree: "/w\($0)", at: Double($0)) }
        let kept = CodingWorktrees.bounded(many)
        precondition(kept.map(\.worktree) == ["/w9", "/w8", "/w7", "/w6", "/w5", "/w4"], "\(kept.map(\.worktree))")
        // Another agent in the same chat has its own six.
        let other = many.map { CodingWorktrees.Launch(agent: "ada", chat: $0.chat, folder: $0.folder, worktree: $0.worktree, at: $0.at) }
        precondition(CodingWorktrees.bounded(many + other).count == 12)
        let chats = (0..<(CodingWorktrees.keptChats + 5)).map {
            CodingWorktrees.Launch(agent: "cody", chat: String(format: "00000000-0000-4000-8000-%012d", $0), folder: "/f", worktree: "/w", at: Double($0))
        }
        let keptChats = CodingWorktrees.bounded(chats)
        precondition(keptChats.count == CodingWorktrees.keptChats)
        precondition(!keptChats.contains { $0.at < 5 }, "the oldest chats go first")

        // A worktree a run was only seen in never pushes out one a run
        // started in, however new the sighting is.
        let started = (0..<6).map { CodingWorktrees.Launch(agent: "cody", chat: chat, folder: "/f", worktree: "/s\($0)", at: Double($0)) }
        let sightings = (0..<4).map {
            CodingWorktrees.Launch(agent: "cody", chat: chat, folder: "/f", worktree: "/n\($0)", at: 100 + Double($0), seen: true)
        }
        let full = CodingWorktrees.bounded(started + sightings)
        precondition(full.map(\.worktree) == ["/s5", "/s4", "/s3", "/s2", "/s1", "/s0"], "\(full.map(\.worktree))")
        // With places left over, the newest sightings take them.
        let some = CodingWorktrees.bounded(sightings + Array(started.prefix(4)))
        precondition(some.map(\.worktree) == ["/n3", "/n2", "/s3", "/s2", "/s1", "/s0"], "\(some.map(\.worktree))")
        precondition(some.map(\.isSighting) == [true, true, false, false, false, false])
        // Among the chats too: a chat with only a sighting never takes the place of one with a start.
        let seenOnly = (0..<5).map {
            CodingWorktrees.Launch(
                agent: "cody", chat: String(format: "11111111-0000-4000-8000-%012d", $0), folder: "/f", worktree: "/w",
                at: 1_000_000 + Double($0), seen: true)
        }
        let both = CodingWorktrees.bounded(seenOnly + Array(chats.prefix(CodingWorktrees.keptChats)))
        precondition(both.count == CodingWorktrees.keptChats && !both.contains(where: \.isSighting))
        precondition(CodingWorktrees.bounded(seenOnly + Array(chats.prefix(CodingWorktrees.keptChats - 2))).filter(\.isSighting).map(\.at) == [1_000_004, 1_000_003])
    }

    /// The lines of the file as they are written, by worktree path.
    static func lines(_ file: URL) -> [String: [String: Any]] {
        guard let data = try? Data(contentsOf: file),
              let all = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
        else { return [:] }
        var found: [String: [String: Any]] = [:]
        for line in all { found[line["worktree"] as? String ?? ""] = line }
        precondition(found.count == all.count, "one line per worktree here")
        return found
    }

    /// Sightings beside the starts (CodingWorktreeWatch.swift): a file from
    /// before them, which kind wins, and what is taken back.
    static func sightings(in base: URL, folder: String, feature: String, detached: String, commit: String, home: String) throws {
        let files = FileManager.default
        let chat = "cccccccc-1111-4111-8111-111111111111"
        let approved = ["cody": [folder]]
        func listed(_ file: URL) -> [[String: String]] {
            CodingWorktrees.listed(agent: "cody", chat: chat, approved: approved, in: file, personHome: home)
        }
        let onFeature = ["name": "repo-feature", "branch": "feature/one"]
        let onDetached = ["name": "repo-detached", "commit": String(commit.prefix(9))]
        // Which worktree each is: when git made its entry for it.
        guard let featureMade = CodingWorktrees.made(feature, of: folder, personHome: home),
              let detachedMade = CodingWorktrees.made(detached, of: folder, personHome: home)
        else { preconditionFailure("no time for git's entries") }

        // A file as the app wrote it before sightings: its line is a start.
        let ledger = base.appendingPathComponent("from-before.json")
        try Data(#"[{"agent":"cody","chat":"\#(chat)","folder":"\#(folder)","worktree":"\#(detached)","at":5}]"#.utf8).write(to: ledger)
        precondition(listed(ledger) == [onDetached], "\(listed(ledger))")

        // A sighting is written beside it, marked, and the old line is written again as it was.
        CodingWorktrees.recordSeen(
            agent: "cody", chat: chat.uppercased(), folder: folder, worktree: feature, made: featureMade, at: 9, in: ledger)
        var written = lines(ledger)
        precondition(written.count == 2 && written[detached]?["seen"] == nil && written[detached]?["at"] as? Double == 5, "\(written)")
        precondition(written[detached]?["made"] == nil, "the old line says nothing new: \(written)")
        precondition(written[feature]?["seen"] as? Bool == true && written[feature]?["chat"] as? String == chat, "\(written)")
        precondition(written[feature]?["made"] as? String == featureMade, "\(written)")
        let mode = (try files.attributesOfItem(atPath: ledger.path)[.posixPermissions] as? NSNumber)?.intValue
        precondition(mode == 0o600, "\(String(describing: mode))")
        // The start is listed first, though the sighting is newer. Names and branches only.
        precondition(listed(ledger) == [onDetached, onFeature], "\(listed(ledger))")
        precondition(!listed(ledger).flatMap(\.values).contains { $0.contains(base.lastPathComponent) }, "no path leaves the Mac")

        // A sighting never takes the place of a start, and an earlier sighting keeps its time.
        CodingWorktrees.recordSeen(agent: "cody", chat: chat, folder: folder, worktree: detached, made: detachedMade, at: 50, in: ledger)
        CodingWorktrees.recordSeen(agent: "cody", chat: chat, folder: folder, worktree: feature, made: featureMade, at: 60, in: ledger)
        written = lines(ledger)
        precondition(written.count == 2 && written[detached]?["seen"] == nil && written[detached]?["at"] as? Double == 5, "\(written)")
        precondition(written[feature]?["at"] as? Double == 9, "\(written)")
        // Not a chat id: nothing is written.
        CodingWorktrees.recordSeen(agent: "cody", chat: "not-a-chat", folder: folder, worktree: feature, made: featureMade, at: 70, in: ledger)
        precondition(lines(ledger).count == 2)

        // Only a sighting is ever taken back: the start stays, another chat's sighting stays.
        let other = "dddddddd-1111-4111-8111-111111111111"
        CodingWorktrees.recordSeen(agent: "cody", chat: other, folder: folder, worktree: feature, made: featureMade, at: 11, in: ledger)
        CodingWorktrees.forgetSeen(agent: "cody", chat: chat, worktree: detached, in: ledger)
        precondition(listed(ledger) == [onDetached, onFeature], "\(listed(ledger))")
        CodingWorktrees.forgetSeen(agent: "cody", chat: chat.uppercased(), worktree: feature, in: ledger)
        precondition(listed(ledger) == [onDetached], "\(listed(ledger))")
        precondition(
            CodingWorktrees.listed(agent: "cody", chat: other, approved: approved, in: ledger, personHome: home) == [onFeature])
        CodingWorktrees.forgetSeen(agent: "ada", chat: other, worktree: feature, in: ledger)
        precondition(
            CodingWorktrees.listed(agent: "cody", chat: other, approved: approved, in: ledger, personHome: home) == [onFeature])

        // A run that starts in a worktree the chat was seen in: the line becomes a start, and stays.
        CodingWorktrees.recordSeen(agent: "cody", chat: chat, folder: folder, worktree: feature, made: featureMade, at: 12, in: ledger)
        CodingWorktrees.record(.init(agent: "cody", chat: chat, folder: folder, worktree: feature, at: 13), in: ledger)
        CodingWorktrees.forgetSeen(agent: "cody", chat: chat, worktree: feature, in: ledger)
        CodingWorktrees.recordSeen(agent: "cody", chat: chat, folder: folder, worktree: feature, made: featureMade, at: 14, in: ledger)
        let mine = (try JSONSerialization.jsonObject(with: Data(contentsOf: ledger)) as? [[String: Any]] ?? [])
            .filter { $0["chat"] as? String == chat && $0["worktree"] as? String == feature }
        precondition(mine.count == 1 && mine[0]["seen"] == nil && mine[0]["at"] as? Double == 13, "\(mine)")
        precondition(listed(ledger) == [onFeature, onDetached], "\(listed(ledger))")

        // A file that is not a list of lines reads as nothing, and is not a reason to stop.
        let broken = base.appendingPathComponent("broken.json")
        try Data("{not json".utf8).write(to: broken)
        precondition(listed(broken).isEmpty)
        CodingWorktrees.recordSeen(agent: "cody", chat: chat, folder: folder, worktree: feature, made: featureMade, at: 1, in: broken)
        precondition(listed(broken) == [onFeature], "\(listed(broken))")
    }

    /// A line is about one worktree, not about a place. After the worktree
    /// is removed and another is made at the same place, a line that says
    /// which worktree it was is not shown for the new one, and stays in the
    /// file. A start from before that was kept says nothing of it, and is
    /// shown for what is there, as it always was.
    static func madeAgain(in base: URL, folder: String, home: String, git: ([String]) -> Bool) throws {
        let place = CodingPolicy.canonical(base.appendingPathComponent("repo-again").path)
        let approved = ["cody": [folder]]
        func listed(_ chat: String, _ file: URL) -> [[String: String]] {
            CodingWorktrees.listed(agent: "cody", chat: chat, approved: approved, in: file, personHome: home)
        }
        func all(_ file: URL, of chat: String? = nil) -> [[String: Any]] {
            guard let data = try? Data(contentsOf: file),
                  let lines = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
            else { return [] }
            return lines.filter { chat == nil || $0["chat"] as? String == chat }
        }
        func make(_ branch: String) -> String {
            precondition(git(["worktree", "add", "-q", "../repo-again", "-b", branch]), "git worktree add")
            guard let made = CodingWorktrees.made(place, of: folder, personHome: home) else { preconditionFailure("no time for git's entry") }
            return made
        }
        func remove() {
            precondition(git(["worktree", "remove", "--force", place]), "git worktree remove")
        }
        // Three chats: a start from before (it says nothing of which worktree), a start that says, and a sighting.
        let before = "eeeeeeee-1111-4111-8111-111111111111"
        let started = "ffffffff-1111-4111-8111-111111111111"
        let seen = "99999999-1111-4111-8111-111111111111"
        let ledger = base.appendingPathComponent("made-again.json")

        let first = make("made/one")
        // The same after work in the worktree. No time for what is no worktree of the folder.
        precondition(git(["-C", place, "commit", "-q", "--allow-empty", "-m", "work"]) && git(["-C", place, "checkout", "-q", "-b", "made/moved"]))
        precondition(CodingWorktrees.made(place, of: folder, personHome: home) == first)
        precondition(CodingWorktrees.made(folder, of: folder, personHome: home) == nil)
        precondition(CodingWorktrees.made(place + "-nothing", of: folder, personHome: home) == nil)

        try Data(#"[{"agent":"cody","chat":"\#(before)","folder":"\#(folder)","worktree":"\#(place)","at":1}]"#.utf8).write(to: ledger)
        CodingWorktrees.record(.init(agent: "cody", chat: started, folder: folder, worktree: place, at: 2, made: first), in: ledger)
        CodingWorktrees.recordSeen(agent: "cody", chat: seen, folder: folder, worktree: place, made: first, at: 3, in: ledger)
        let one = ["name": "repo-again", "branch": "made/moved"]
        precondition(listed(before, ledger) == [one] && listed(started, ledger) == [one] && listed(seen, ledger) == [one])
        precondition(all(ledger).count == 3 && all(ledger, of: before)[0]["made"] == nil, "\(all(ledger))")
        precondition(all(ledger, of: started)[0]["made"] as? String == first && all(ledger, of: started)[0]["seen"] == nil)

        // Removed: shown for nobody. Another made at the same place.
        remove()
        precondition(listed(before, ledger).isEmpty && listed(started, ledger).isEmpty && listed(seen, ledger).isEmpty)
        let second = make("made/two")
        precondition(second != first, "\(first) \(second)")
        let two = ["name": "repo-again", "branch": "made/two"]
        // The start from before is shown for what is there, as it always was.
        precondition(listed(before, ledger) == [two], "\(listed(before, ledger))")
        // The two that say which worktree are not about this one. Nothing was taken out of the file.
        precondition(listed(started, ledger).isEmpty, "\(listed(started, ledger))")
        precondition(listed(seen, ledger).isEmpty, "\(listed(seen, ledger))")
        precondition(all(ledger).count == 3)

        // Seen in the new one: the old sighting gives way to it, once, and the new one keeps its time.
        CodingWorktrees.recordSeen(agent: "cody", chat: seen, folder: folder, worktree: place, made: second, at: 4, in: ledger)
        CodingWorktrees.recordSeen(agent: "cody", chat: seen, folder: folder, worktree: place, made: second, at: 5, in: ledger)
        let mine = all(ledger, of: seen)
        precondition(mine.count == 1 && mine[0]["made"] as? String == second && mine[0]["at"] as? Double == 4 && mine[0]["seen"] as? Bool == true, "\(mine)")
        precondition(listed(seen, ledger) == [two])

        // The chat that started in the first is seen in the second: written beside its start, which stays.
        CodingWorktrees.recordSeen(agent: "cody", chat: started, folder: folder, worktree: place, made: second, at: 6, in: ledger)
        var theirs = all(ledger, of: started)
        precondition(theirs.count == 2 && theirs.contains { $0["seen"] == nil && $0["made"] as? String == first && $0["at"] as? Double == 2 }, "\(theirs)")
        precondition(listed(started, ledger) == [two])
        // Taken back: only the sighting goes.
        CodingWorktrees.forgetSeen(agent: "cody", chat: started, worktree: place, in: ledger)
        theirs = all(ledger, of: started)
        precondition(theirs.count == 1 && theirs[0]["seen"] == nil && listed(started, ledger).isEmpty, "\(theirs)")
        // A run that starts in the second: one line, a start, about the second.
        CodingWorktrees.recordSeen(agent: "cody", chat: started, folder: folder, worktree: place, made: second, at: 7, in: ledger)
        CodingWorktrees.record(.init(agent: "cody", chat: started, folder: folder, worktree: place, at: 8, made: second), in: ledger)
        theirs = all(ledger, of: started)
        precondition(theirs.count == 1 && theirs[0]["seen"] == nil && theirs[0]["made"] as? String == second, "\(theirs)")
        precondition(listed(started, ledger) == [two])

        // The chat with the start from before is seen in the second: the start is the record, and nothing is added.
        CodingWorktrees.recordSeen(agent: "cody", chat: before, folder: folder, worktree: place, made: second, at: 9, in: ledger)
        let old = all(ledger, of: before)
        precondition(old.count == 1 && old[0]["seen"] == nil && old[0]["made"] == nil && old[0]["at"] as? Double == 1, "\(old)")

        // A sighting that does not say which worktree cannot be checked: shown for none, and one that says takes its place.
        let unsaid = base.appendingPathComponent("unsaid.json")
        try Data(#"[{"agent":"cody","chat":"\#(seen)","folder":"\#(folder)","worktree":"\#(place)","at":1,"seen":true}]"#.utf8).write(to: unsaid)
        precondition(listed(seen, unsaid).isEmpty)
        CodingWorktrees.recordSeen(agent: "cody", chat: seen, folder: folder, worktree: place, made: second, at: 2, in: unsaid)
        precondition(all(unsaid).count == 1 && listed(seen, unsaid) == [two], "\(all(unsaid))")
        remove()
    }

    static func worktrees(in base: URL) throws {
        let files = FileManager.default
        try files.createDirectory(at: base, withIntermediateDirectories: true)
        let repo = base.appendingPathComponent("repo")
        let path = { (url: URL) in CodingPolicy.canonical(url.path) }
        @discardableResult
        func git(_ arguments: [String], in directory: URL? = nil) -> String? {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
            process.arguments = ["-C", (directory ?? repo).path, "-c", "user.email=t@t", "-c", "user.name=t"] + arguments
            let output = Pipe()
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            guard (try? process.run()) != nil else { return nil }
            let data = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return process.terminationStatus == 0 ? String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines) : nil
        }
        let home = path(base.appendingPathComponent("home"))
        try files.createDirectory(atPath: home, withIntermediateDirectories: true)
        try files.createDirectory(at: repo, withIntermediateDirectories: true)
        guard git(["init", "-q"]) != nil, git(["commit", "-q", "--allow-empty", "-m", "first"]) != nil,
              git(["worktree", "add", "-q", "../repo-feature", "-b", "feature/one"]) != nil,
              git(["worktree", "add", "-q", "--detach", "../repo-detached"]) != nil,
              git(["worktree", "add", "-q", "../one/same", "-b", "same-one"]) != nil,
              git(["worktree", "add", "-q", "../two/same", "-b", "same-two"]) != nil
        else {
            print("coding worktrees: no git here, the real worktrees are skipped")
            return
        }
        let folder = path(repo)
        let feature = path(base.appendingPathComponent("repo-feature"))
        let detached = path(base.appendingPathComponent("repo-detached"))

        // Exactly one linked worktree with the name.
        precondition(CodingWorktrees.resolve("repo-feature", of: folder, personHome: home) == .found(feature))
        precondition(CodingWorktrees.resolve("repo-detached", of: folder, personHome: home) == .found(detached))
        precondition(CodingWorktrees.refusal(.found(feature), name: "repo-feature") == nil)
        // Two with the same name: neither, and nothing starts.
        precondition(CodingWorktrees.resolve("same", of: folder, personHome: home) == .ambiguous)
        precondition(CodingWorktrees.refusal(.ambiguous, name: "same")?.code == "worktree_ambiguous")
        // The folder itself is not one of its worktrees.
        precondition(CodingWorktrees.resolve("repo", of: folder, personHome: home) == .notFound)
        // A folder beside it that git does not link, even one that says it is a worktree.
        try files.createDirectory(at: base.appendingPathComponent("repo-loose"), withIntermediateDirectories: true)
        try Data("gitdir: \(folder)/.git/worktrees/repo-feature\n".utf8).write(to: base.appendingPathComponent("repo-loose/.git"))
        precondition(CodingWorktrees.resolve("repo-loose", of: folder, personHome: home) == .notFound)
        precondition(CodingWorktrees.resolve("nothing-here", of: folder, personHome: home) == .notFound)
        precondition(CodingWorktrees.refusal(.notFound, name: "nothing-here")?.code == "worktree_not_found")
        // A worktree is not a picked folder: it has no worktrees of its own.
        precondition(CodingWorktrees.resolve("repo-detached", of: feature, personHome: home) == .notFound)
        // Another repository's worktree of the same name is not this folder's.
        let other = base.appendingPathComponent("other")
        try files.createDirectory(at: other, withIntermediateDirectories: true)
        if git(["init", "-q"], in: other) != nil, git(["commit", "-q", "--allow-empty", "-m", "first"], in: other) != nil,
           git(["worktree", "add", "-q", "../elsewhere/repo-other", "-b", "x"], in: other) != nil {
            precondition(CodingWorktrees.resolve("repo-other", of: folder, personHome: home) == .notFound)
        }

        // What each has checked out, from git's own files.
        precondition(CodingWorktrees.head(of: feature) == .init(branch: "feature/one", commit: nil))
        let commit = git(["rev-parse", "HEAD"]) ?? ""
        let head = CodingWorktrees.head(of: detached)
        precondition(head?.branch == nil && head?.commit == String(commit.prefix(9)) && commit.count >= 40, "\(String(describing: head))")
        precondition(CodingWorktrees.head(of: path(base.appendingPathComponent("home"))) == nil)

        // Written down per chat; listed by name and branch only.
        let ledger = base.appendingPathComponent("coding-worktrees.json")
        let chat = "AAAAAAAA-1111-4111-8111-111111111111"
        let approved = ["cody": [folder]]
        let now = Date().timeIntervalSince1970
        CodingWorktrees.record(.init(agent: "cody", chat: chat, folder: folder, worktree: detached, at: now), in: ledger)
        CodingWorktrees.record(.init(agent: "cody", chat: chat, folder: folder, worktree: feature, at: now + 1), in: ledger)
        CodingWorktrees.record(.init(agent: "cody", chat: chat, folder: folder, worktree: feature, at: now + 2), in: ledger)
        // Not a chat id: nothing is written.
        CodingWorktrees.record(.init(agent: "cody", chat: "not-a-chat", folder: folder, worktree: feature, at: now), in: ledger)
        let mode = (try files.attributesOfItem(atPath: ledger.path)[.posixPermissions] as? NSNumber)?.intValue
        precondition(mode == 0o600, "\(String(describing: mode))")

        let listed = CodingWorktrees.listed(agent: "cody", chat: chat.lowercased(), approved: approved, in: ledger, personHome: home)
        precondition(listed == [
            ["name": "repo-feature", "branch": "feature/one"],
            ["name": "repo-detached", "commit": String(commit.prefix(9))],
        ], "\(listed)")
        precondition(!listed.flatMap(\.values).contains { $0.contains(base.lastPathComponent) }, "no path leaves the Mac")
        // Another agent, another chat, or no chat id: nothing.
        precondition(CodingWorktrees.listed(agent: "ada", chat: chat, approved: ["ada": [folder]], in: ledger, personHome: home).isEmpty)
        precondition(CodingWorktrees.listed(agent: "cody", chat: "bbbbbbbb-1111-4111-8111-111111111111", approved: approved, in: ledger, personHome: home).isEmpty)
        precondition(CodingWorktrees.listed(agent: "cody", chat: "not-a-chat", approved: approved, in: ledger, personHome: home).isEmpty)
        // The folder no longer picked for the agent: nothing.
        precondition(CodingWorktrees.listed(agent: "cody", chat: chat, approved: ["cody": []], in: ledger, personHome: home).isEmpty)

        try sightings(in: base, folder: folder, feature: feature, detached: detached, commit: commit, home: home)
        try madeAgain(in: base, folder: folder, home: home, git: { git($0) != nil })

        // A worktree removed is no longer shown, and none is guessed in its place.
        precondition(git(["worktree", "remove", "--force", feature]) != nil)
        let after = CodingWorktrees.listed(agent: "cody", chat: chat, approved: approved, in: ledger, personHome: home)
        precondition(after == [["name": "repo-detached", "commit": String(commit.prefix(9))]], "\(after)")
        // A new worktree made with an old name is a new checkout: the launch
        // was for another path that is gone, so neither is shown.
        precondition(git(["worktree", "add", "-q", "../elsewhere2/repo-feature", "-b", "again"]) != nil)
        let again = CodingWorktrees.listed(agent: "cody", chat: chat, approved: approved, in: ledger, personHome: home)
        precondition(again == after, "\(again)")
    }
}
