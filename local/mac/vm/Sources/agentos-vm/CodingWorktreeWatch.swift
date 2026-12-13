import Darwin
import Foundation

/// A worktree a chat's coding run made while it ran, noticed here so the
/// chat's row can show it (docs/mac-coding-folder.md, "A worktree a run made
/// while it worked").
///
/// A chat rarely comes to a worktree through `mac_folder_open` with
/// `worktree` (CodingWorktrees.swift). The usual way is that the coding tool,
/// started in the picked folder, reads the repository's instructions, runs
/// `git worktree add` itself and goes on working there, naming the worktree
/// in each command. Its own process stays in the folder, so nothing about the
/// run says where it works, and the chat's row showed no worktree (the owner
/// asked why on 2026-12-05: four runs of three chats were going in one
/// folder, every one of them with the folder as its working directory).
///
/// So while a run is going, this looks every `every` seconds at two things:
///
///   1. The worktrees of the checkout the run was started in, from git's own
///      files (`CodingPolicy.linked`). One whose entry git made since the
///      looking began is new (`CodingPolicy.made`: a worktree is told by when
///      git made its entry, not by where it is). It could be the doing of any
///      chat with a run going in that repository at that moment: those chats
///      are kept beside it, and it is never shown for any other chat.
///   2. The processes those chats' runs have started. A new worktree is
///      written down for a chat only when, at `looksNeeded` looks, a process
///      that descends from that chat's own run had its working directory
///      inside it.
///
/// Nothing is taken from the timing alone. This app sees only its own runs,
/// and a worktree that appears during one may be the person's own doing in a
/// terminal, or another app's. One look is not enough either: a chat's run
/// that only looks into another chat's worktree (`git -C <worktree> status`)
/// can be there at the moment of one look. When processes of two of the chats
/// that were going are seen in the same new worktree, at one look each
/// already, it is shown for neither, and a sighting already written for one
/// of them is taken back.
///
/// What this cannot see, and so does not show:
///
///   - A worktree that was there before a run of the chat was going (in this
///     start of the app), or that was made while no run was going. A chat that
///     only works in such a worktree gets nothing from here. (One that was
///     there but could not be read at any look until now, its link broken or
///     its disk away, is taken for new by the first look that reads it.)
///   - Work that is not found at two looks: commands shorter than `every`
///     may each run between two looks, and the tool's own reading and writing
///     of files starts no process at all.
///   - A process whose parent has ended (a server started in a session of its
///     own): it no longer leads back to its run.
///   - What was noticed but not yet seen when the app quits: it is kept only
///     in memory.
///
/// Each of those leaves the chat's row as it was. A run that starts in a
/// worktree is still written down by `CodingRuns.start`, and that line is
/// never replaced or removed from here (`CodingWorktrees.recordSeen`,
/// `forgetSeen`).
///
/// Only read, and only for this person's processes: their numbers, parents,
/// start times and working directories. No arguments and no environment. Of
/// the checkout, git's pointer files and when each worktree's entry was made.
/// Nothing here starts a run, decides where one starts, or is read by one.
final class CodingWorktreeWatch: @unchecked Sendable {
    static let shared = CodingWorktreeWatch()

    /// What is read from this Mac. The tests give their own.
    struct Looks: Sendable {
        /// The person's home: a worktree that is too wide never counts (`CodingPolicy.tooWide`).
        var home: String = NSHomeDirectory()
        var table: @Sendable () -> [MacServers.Proc] = { MacServers.processTable() }
        var process: @Sendable (pid_t) -> MacServers.Proc? = { MacServers.process($0) }
        var directory: @Sendable (pid_t) -> String? = { MacServers.workingDirectory($0) }
        var now: @Sendable () -> Double = { Date().timeIntervalSince1970 }
    }

    /// One chat of one agent.
    struct Chat: Hashable, Sendable {
        let agent: String
        let chat: String
    }

    private struct Run {
        let chat: Chat
        /// The folder picked for the agent that the run was started for.
        let folder: String
        /// The checkout at the top of that folder's repository: the folder
        /// itself, unless the folder picked is a worktree of another.
        let repository: String
        let pid: pid_t
        /// When the run's process started. With `pid` it names one process:
        /// a number alone can be given out again.
        let startedAt: Int64?
        let file: URL
    }

    /// A worktree that appeared while runs were going.
    private struct Candidate {
        let repository: String
        /// When git made its entry for it: which worktree this is. Another
        /// one made later at the same place is not it.
        let made: String
        /// The chats with a run going in the repository when it appeared.
        let among: Set<Chat>
        /// Those of them a process of whose run was seen working in it, and at how many looks.
        var looks: [Chat: Int] = [:]
        /// The chat it is written down for, and in which file.
        var written: (chat: Chat, file: URL)?
        /// Seen for two chats: shown for neither, for as long as it is known here.
        var unclear = false
        let number: Int
    }

    /// The seconds between two looks. A command that lives this long is seen.
    static let every: TimeInterval = 1
    /// The looks at which a chat's run must be found in a new worktree before
    /// it is written down for the chat. They need not follow each other, nor
    /// find the same process.
    static let looksNeeded = 2
    /// New worktrees remembered at once. More is a loop making them, not work.
    static let keptCandidates = 200

    private let looks: Looks
    private let every: TimeInterval?
    private let log: @Sendable (String) -> Void
    private let lock = NSLock()
    private let queue = DispatchQueue(label: "agent-os.coding-worktree-watch", qos: .utility)
    private var runs: [String: Run] = [:]
    /// The worktrees each watched checkout had at the last look, each with
    /// when git made its entry for it.
    private var known: [String: [String: String]] = [:]
    /// Every such time read in a watched checkout since the looking began
    /// there: a worktree met before is not new, wherever it is now.
    private var met: [String: Set<String>] = [:]
    private var candidates: [String: Candidate] = [:]
    private var numbered = 0
    private var timer: DispatchSourceTimer?

    /// `every: nil` looks only when `look()` is called (the tests).
    init(
        looks: Looks = Looks(), every: TimeInterval? = CodingWorktreeWatch.every,
        log: @escaping @Sendable (String) -> Void = { FileHandle.standardError.write(Data("agent-os-vm: \($0)\n".utf8)) }
    ) {
        self.looks = looks
        self.every = every
        self.log = log
    }

    // MARK: Runs coming and going

    /// A run has started, as the process `pid`, for `agent` in `folder` (the
    /// folder picked for the agent, whether or not the run started in a
    /// worktree of it). Sightings for its chat are written to `file`. A run
    /// with no chat is counted too, as a chat nothing is ever written for:
    /// it can also make a worktree.
    func started(id: String, pid: pid_t, agent: String, chat: String?, folder: String, file: URL) {
        let folder = CodingPolicy.canonical(folder)
        let named = chat.flatMap { CodingWorktrees.isChatId($0) ? $0.lowercased() : nil }
        let run = Run(
            chat: Chat(agent: agent, chat: named ?? "run " + id), folder: folder,
            repository: CodingPolicy.repository(of: folder, home: looks.home),
            pid: pid, startedAt: looks.process(pid)?.startedAt, file: file)
        lock.lock()
        defer { lock.unlock() }
        // Before this run counts: what appeared up to now is not its doing.
        notice(in: run.repository)
        runs[id] = run
        // The first run in a checkout: everything there now was there before it.
        notice(in: run.repository)
        keepLooking()
    }

    /// The run has ended. What appeared while it was going stays remembered
    /// for its chat: a later run of that chat can still be seen working in it.
    func ended(id: String) {
        lock.lock()
        defer { lock.unlock() }
        guard let run = runs[id] else { return }
        // While it still counts: what appeared since the last look may be its doing.
        notice(in: run.repository)
        runs[id] = nil
        notice(in: run.repository)
        if runs.isEmpty { stopLooking() }
    }

    /// One look: what is new in each checkout a run is going in, then who works in it.
    func look() {
        lock.lock()
        defer { lock.unlock() }
        guard !runs.isEmpty else { return stopLooking() }
        for repository in Set(runs.values.map(\.repository)).sorted() { notice(in: repository) }
        sample()
    }

    private func keepLooking() {
        guard timer == nil, let every else { return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + every, repeating: every, leeway: .milliseconds(100))
        timer.setEventHandler { [weak self] in self?.look() }
        timer.resume()
        self.timer = timer
    }

    private func stopLooking() {
        timer?.cancel()
        timer = nil
    }

    // MARK: What is new

    /// Reads the checkout's worktrees and finds the new ones. Called with the
    /// lock held, and before every change to `runs`, so the runs going now
    /// are exactly the runs that were going since the last look.
    ///
    /// A checkout is looked at only while a run is going that was started
    /// for that very folder: a folder the person picked. When the only runs
    /// in a repository were started for a worktree of it that was picked by
    /// itself, its checkout was not picked, and is not read.
    ///
    /// New is a worktree whose entry git made since the looking began here:
    /// one never met at an earlier look. A worktree that could not be read
    /// at one look (git writing its pointer again, a disk away for a moment)
    /// and is back at the next is the one it was, and what is remembered of
    /// it stays. One that cannot be told from another (no such time is kept)
    /// is left out altogether.
    private func notice(in repository: String) {
        guard runs.values.contains(where: { $0.repository == repository && $0.folder == repository }) else {
            known[repository] = nil
            met[repository] = nil
            return
        }
        var now: [String: String] = [:]
        for linked in CodingPolicy.linked(of: repository, home: looks.home) {
            if let made = CodingPolicy.made(linked.entry) { now[linked.worktree] = made }
        }
        let before = known.updateValue(now, forKey: repository)
        // Another worktree stands where a remembered one stood: that one is gone.
        for (path, candidate) in candidates where candidate.repository == repository {
            if let made = now[path], made != candidate.made { candidates[path] = nil }
        }
        let metBefore = met[repository] ?? []
        met[repository] = metBefore.union(now.values)
        // The first look: all of it was there before.
        guard before != nil else { return }
        let going = Set(runs.values.filter { $0.repository == repository }.map(\.chat))
        for (path, made) in now.sorted(by: { $0.key < $1.key }) where !metBefore.contains(made) && candidates[path] == nil {
            numbered += 1
            candidates[path] = Candidate(repository: repository, made: made, among: going, number: numbered)
            log("a new worktree, \(Self.name(path)), appeared while \(going.count) chat\(going.count == 1 ? " had a run" : "s had runs") going in its folder")
        }
        if candidates.count > Self.keptCandidates {
            for (path, _) in candidates.sorted(by: { $0.value.number < $1.value.number }).prefix(candidates.count - Self.keptCandidates) {
                candidates[path] = nil
            }
        }
    }

    // MARK: Who works in it

    /// Looks for processes of the runs going now inside the new worktrees
    /// that are still open: there at this look, not unclear, and either
    /// written for nobody yet or able to turn unclear (more than one chat was
    /// going when it appeared).
    private func sample() {
        let open = candidates.filter { path, candidate in
            !candidate.unclear && (candidate.written == nil || candidate.among.count > 1)
                && known[candidate.repository]?[path] == candidate.made
        }
        guard !open.isEmpty else { return }
        let asked = runs.values.filter { run in
            run.startedAt != nil && open.values.contains { $0.repository == run.repository && $0.among.contains(run.chat) }
        }
        guard !asked.isEmpty else { return }
        let table = looks.table()
        var sightings: [String: Set<Chat>] = [:]
        for run in asked {
            guard let startedAt = run.startedAt, let worktrees = known[run.repository].map({ Set($0.keys) }) else { continue }
            for process in Self.family(of: run.pid, startedAt: startedAt, in: table) {
                guard let directory = looks.directory(process.pid),
                    let place = Self.place(of: directory, among: worktrees),
                    let candidate = open[place], candidate.repository == run.repository, candidate.among.contains(run.chat),
                    // Still that process: its number was not given to another between the two reads.
                    looks.process(process.pid)?.startedAt == process.startedAt
                else { continue }
                sightings[place, default: []].insert(run.chat)
            }
        }
        for (path, chats) in sightings.sorted(by: { $0.key < $1.key }) { settle(path, seenFor: chats) }
    }

    /// One look found processes of these chats' runs in the new worktree.
    /// Each chat counts once for the look, however many processes it had there.
    private func settle(_ path: String, seenFor chats: Set<Chat>) {
        guard var candidate = candidates[path] else { return }
        for chat in chats { candidate.looks[chat, default: 0] += 1 }
        if candidate.looks.count > 1 {
            // One look of a second chat is enough for this: it is no longer clear whose it is.
            candidate.unclear = true
            if let written = candidate.written {
                CodingWorktrees.forgetSeen(agent: written.chat.agent, chat: written.chat.chat, worktree: path, in: written.file)
                candidate.written = nil
            }
            log("runs of \(candidate.looks.count) chats were seen working in the new worktree \(Self.name(path)): it is shown for none of them")
        } else if candidate.written == nil, let (chat, count) = candidate.looks.first, count >= Self.looksNeeded,
            // Written for the folder picked for that chat's agent: only a run
            // started for the checkout itself has one this is a worktree of.
            let run = runs.values.first(where: {
                $0.chat == chat && $0.repository == candidate.repository && $0.folder == candidate.repository
            }),
            CodingWorktrees.isChatId(chat.chat)
        {
            CodingWorktrees.recordSeen(
                agent: chat.agent, chat: chat.chat, folder: run.folder, worktree: path, made: candidate.made, at: looks.now(),
                in: run.file)
            candidate.written = (chat, run.file)
            log("a run of chat \(chat.chat) was seen working in the new worktree \(Self.name(path)): written down for that chat")
        }
        candidates[path] = candidate
    }

    // MARK: Processes and places

    /// The process `root` (that very one: the same number and the same
    /// start) with every process that descends from it, as `table` has them.
    /// A link counts only when the parent started no later than the child:
    /// a parent's number given out again names a process started after it.
    static func family(of root: pid_t, startedAt: Int64, in table: [MacServers.Proc]) -> [MacServers.Proc] {
        var known: [pid_t: MacServers.Proc] = [:]
        for process in table { known[process.pid] = process }
        guard root > 1, let top = known[root], top.startedAt == startedAt else { return [] }
        var children: [pid_t: [MacServers.Proc]] = [:]
        for process in known.values where process.pid != process.parent {
            guard let parent = known[process.parent], parent.startedAt <= process.startedAt else { continue }
            children[parent.pid, default: []].append(process)
        }
        var family = [top]
        var seen: Set<pid_t> = [root]
        var index = 0
        while index < family.count {
            for child in (children[family[index].pid] ?? []).sorted(by: { $0.pid < $1.pid }) where seen.insert(child.pid).inserted {
                family.append(child)
            }
            index += 1
        }
        return family
    }

    /// The worktree `directory` is in: the innermost of `worktrees` that is
    /// it or holds it, or nil. A worktree inside the checkout, or inside
    /// another worktree, is told apart from the folder around it that way.
    static func place(of directory: String, among worktrees: Set<String>) -> String? {
        let path = CodingPolicy.canonical(directory)
        return worktrees
            .filter { $0 != "/" && (path == $0 || path.hasPrefix($0 + "/")) }
            .max(by: { $0.count < $1.count })
    }

    /// A worktree's folder name, for the log. Never its path.
    private static func name(_ path: String) -> String {
        URL(fileURLWithPath: path).lastPathComponent
    }
}
