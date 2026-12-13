import Darwin
import Foundation

/// Run with the sources it needs, and stand-ins for the VM tool's `Home` and `VMError`:
/// swiftc -swift-version 5 local/mac/vm/Sources/agentos-vm/{MacServers,Network,Preview,CodingPolicy,CodingWorktrees,CodingWorktreeWatch}.swift \
///   local/mac/tests/CodingWorktreeWatchTests.swift -o /tmp/coding-worktree-watch && /tmp/coding-worktree-watch
///
/// Real git worktrees in a temporary folder, and processes that are made up
/// (so a number can be given out again between two reads), then a real run
/// of real processes. What is checked is what the chat list would be told.
struct Home: Sendable {
    let root: URL
    var codingFolders: URL { root.appendingPathComponent("coding-folders.json") }
}

struct VMError: Error {
    init(_ description: String) {}
}

/// The processes of a Mac that is not there.
final class World: @unchecked Sendable {
    private let lock = NSLock()
    private var procs: [pid_t: MacServers.Proc] = [:]
    private var directories: [pid_t: String] = [:]
    private var next: [pid_t: (proc: MacServers.Proc, directory: String?)] = [:]
    private var clock = 1_000.0

    /// A process, started at `pid` seconds unless said otherwise, so a parent with a lower number is older.
    func start(_ pid: pid_t, under parent: pid_t, at startedAt: Int64? = nil, in directory: String? = nil) {
        lock.lock()
        defer { lock.unlock() }
        procs[pid] = MacServers.Proc(pid: pid, parent: parent, group: pid, startedAt: startedAt ?? Int64(pid) * 1000)
        directories[pid] = directory.map(World.kernel)
    }

    func end(_ pid: pid_t) {
        lock.lock()
        defer { lock.unlock() }
        procs[pid] = nil
        directories[pid] = nil
    }

    /// Once its working directory has been read, `pid` names another
    /// process: the first has ended and its number was given out again.
    func givenOut(_ pid: pid_t, under parent: pid_t, at startedAt: Int64, in directory: String?) {
        lock.lock()
        defer { lock.unlock() }
        next[pid] = (MacServers.Proc(pid: pid, parent: parent, group: pid, startedAt: startedAt), directory.map(World.kernel))
    }

    /// A path as the kernel gives it: the real one, where `/var` is `/private/var`.
    static func kernel(_ path: String) -> String {
        path.hasPrefix("/var/") || path.hasPrefix("/tmp/") ? "/private" + path : path
    }

    func looks(home: String) -> CodingWorktreeWatch.Looks {
        CodingWorktreeWatch.Looks(
            home: home,
            table: { [self] in
                lock.lock()
                defer { lock.unlock() }
                return procs.values.sorted { $0.pid < $1.pid }
            },
            process: { [self] pid in
                lock.lock()
                defer { lock.unlock() }
                return procs[pid]
            },
            directory: { [self] pid in
                lock.lock()
                defer { lock.unlock() }
                let directory = directories[pid]
                if let other = next.removeValue(forKey: pid) {
                    procs[pid] = other.proc
                    directories[pid] = other.directory
                }
                return directory
            },
            now: { [self] in
                lock.lock()
                defer { lock.unlock() }
                clock += 1
                return clock
            })
    }
}

/// What the watch wrote to the log.
final class Said: @unchecked Sendable {
    private let lock = NSLock()
    private var lines: [String] = []
    func add(_ line: String) {
        lock.lock()
        lines.append(line)
        lock.unlock()
    }
    var all: [String] {
        lock.lock()
        defer { lock.unlock() }
        return lines
    }
}

/// A repository in a folder of its own, a list file, and a watch over them.
final class Scene {
    let base: URL
    let repo: URL
    /// The folder the person picked, as the app keeps it.
    let folder: String
    let home: String
    let ledger: URL
    let world = World()
    let said = Said()
    let watch: CodingWorktreeWatch

    /// Nil where there is no git.
    static func make(_ name: String, in root: URL, every: TimeInterval? = nil, real: Bool = false) throws -> Scene? {
        let scene = try Scene(name, in: root, every: every, real: real)
        guard scene.git(["init", "-q"]) != nil, scene.git(["commit", "-q", "--allow-empty", "-m", "first"]) != nil else { return nil }
        return scene
    }

    private init(_ name: String, in root: URL, every: TimeInterval?, real: Bool) throws {
        base = root.appendingPathComponent(name)
        repo = base.appendingPathComponent("repo")
        try FileManager.default.createDirectory(at: repo, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: base.appendingPathComponent("home"), withIntermediateDirectories: true)
        folder = CodingPolicy.canonical(repo.path)
        home = CodingPolicy.canonical(base.appendingPathComponent("home").path)
        ledger = base.appendingPathComponent("coding-worktrees.json")
        let said = self.said
        watch = CodingWorktreeWatch(
            looks: real ? CodingWorktreeWatch.Looks(home: home) : world.looks(home: home), every: every, log: { said.add($0) })
    }

    @discardableResult
    func git(_ arguments: [String]) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
        process.arguments = ["-C", repo.path, "-c", "user.email=t@t", "-c", "user.name=t"] + arguments
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return nil }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return process.terminationStatus == 0 ? String(decoding: data, as: UTF8.self) : nil
    }

    /// `git worktree add`, beside the folder (or at `at`, from the folder). Its path as the app keeps it.
    func add(_ name: String, at: String? = nil, branch: String? = nil) -> String {
        let place = at ?? "../" + name
        precondition(git(["worktree", "add", "-q", place, "-b", branch ?? name]) != nil, "git worktree add \(place)")
        return CodingPolicy.canonical(repo.appendingPathComponent(place).standardizedFileURL.path)
    }

    func remove(_ worktree: String) {
        precondition(git(["worktree", "remove", "--force", worktree]) != nil, "git worktree remove")
    }

    /// A run starts: its own process, in the folder, and the watch is told.
    func start(_ id: String, pid: pid_t, agent: String = "cody", chat: String?, for picked: String? = nil) {
        world.start(pid, under: 1, in: picked ?? folder)
        watch.started(id: id, pid: pid, agent: agent, chat: chat, folder: picked ?? folder, file: ledger)
    }

    func end(_ id: String, pid: pid_t) {
        world.end(pid)
        watch.ended(id: id)
    }

    /// As many looks as it takes to write down a chat that is seen at each of them.
    func look(_ times: Int = CodingWorktreeWatch.looksNeeded) {
        for _ in 0..<times { watch.look() }
    }

    /// git's pointer for the worktree `name` cannot be read at one look, and can again at the next.
    func blink(_ name: String) throws {
        let pointer = repo.appendingPathComponent(".git/worktrees/\(name)/gitdir")
        let kept = try Data(contentsOf: pointer)
        try Data().write(to: pointer)
        watch.look()
        try kept.write(to: pointer)
        watch.look()
    }

    /// What the chat list is told for this chat.
    func listed(_ chat: String, agent: String = "cody", picked: String? = nil) -> [[String: String]] {
        CodingWorktrees.listed(agent: agent, chat: chat, approved: [agent: [picked ?? folder]], in: ledger, personHome: home)
    }

    func names(_ chat: String, agent: String = "cody") -> [String] {
        listed(chat, agent: agent).compactMap { $0["name"] }
    }

    /// Every line of the list file, as written.
    func lines() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: ledger) else { return [] }
        return (try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]) ?? []
    }
}

@main
enum CodingWorktreeWatchTests {
    static let a = "aaaaaaaa-0000-4000-8000-000000000001"
    static let b = "bbbbbbbb-0000-4000-8000-000000000002"
    static var checks = 0

    static func expect(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String = "", line: UInt = #line) {
        checks += 1
        precondition(condition(), "line \(line): \(message())")
    }

    static func main() throws {
        families()
        places()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("agent-os-worktree-watch-\(getpid())")
        defer { try? FileManager.default.removeItem(at: root) }
        guard try Scene.make("probe", in: root) != nil else {
            print("coding worktree watch: no git here, only the process and path rules were checked (\(checks) checks)")
            return
        }
        try alone(root)
        try strangers(root)
        try numbersGivenOutAgain(root)
        try twoChats(root)
        try oneLookIsNotEnough(root)
        try startedAfterItAppeared(root)
        try endedBeforeTheNextLook(root)
        try startsStay(root)
        try insideAndBeside(root)
        try aWorktreePickedByItself(root)
        try removedAndMadeAgain(root)
        try anotherAtTheSamePlace(root)
        try unreadableForOneLook(root)
        try halfMade(root)
        try aRunWithNoChat(root)
        try manyAtOnce(root)
        try byItself(root)
        try realProcesses(root)
        print("coding worktree watch: ok (\(checks) checks)")
    }

    // MARK: Processes and paths

    /// A run's processes: that very process and what descends from it.
    static func families() {
        func proc(_ pid: pid_t, _ parent: pid_t, _ startedAt: Int64) -> MacServers.Proc {
            MacServers.Proc(pid: pid, parent: parent, group: pid, startedAt: startedAt)
        }
        let table = [
            proc(1, 0, 0), proc(100, 1, 1000), proc(101, 100, 1100), proc(102, 101, 1200),
            // Started in the same millisecond as its parent.
            proc(103, 102, 1200),
            // Another run's.
            proc(200, 1, 900), proc(201, 200, 950),
            // Says 100 is its parent, and is older than it: that 100 ended, and the number was given out again.
            proc(300, 100, 500), proc(301, 300, 600),
            // Its own parent, and two that name each other: neither can happen, and neither may hang.
            proc(400, 400, 2000), proc(401, 400, 2100), proc(500, 501, 3000), proc(501, 500, 3000),
        ]
        func family(_ root: pid_t, _ startedAt: Int64) -> [pid_t] {
            CodingWorktreeWatch.family(of: root, startedAt: startedAt, in: table).map(\.pid)
        }
        expect(family(100, 1000) == [100, 101, 102, 103], "\(family(100, 1000))")
        // The same number with another start is another process.
        expect(family(100, 999).isEmpty && family(100, 1001).isEmpty)
        expect(family(200, 900) == [200, 201])
        expect(family(300, 500) == [300, 301])
        // Never launchd, which everything descends from, and never a number nobody has.
        expect(family(1, 0).isEmpty && family(0, 0).isEmpty && family(999, 0).isEmpty)
        expect(family(400, 2000) == [400, 401])
        expect(Set(family(500, 3000)) == [500, 501])
        expect(CodingWorktreeWatch.family(of: 100, startedAt: 1000, in: []).isEmpty)
    }

    /// The worktree a working directory is in: the innermost one, by whole folder names.
    static func places() {
        let worktrees: Set<String> = [
            "/p/repo-feature", "/p/repo-feature-2", "/p/repo-feature/nested", "/p/repo/.claude/worktrees/inner",
        ]
        func place(_ directory: String) -> String? { CodingWorktreeWatch.place(of: directory, among: worktrees) }
        expect(place("/p/repo-feature") == "/p/repo-feature")
        expect(place("/p/repo-feature/apps/web") == "/p/repo-feature")
        // A neighbour with a longer name is not inside.
        expect(place("/p/repo-feature-2") == "/p/repo-feature-2" && place("/p/repo-feature-22") == nil)
        // A worktree inside another, and one inside the checkout.
        expect(place("/p/repo-feature/nested/src") == "/p/repo-feature/nested")
        expect(place("/p/repo/.claude/worktrees/inner/src") == "/p/repo/.claude/worktrees/inner")
        // The checkout itself, a folder inside it, and folders around them are no worktree.
        for outside in ["/p/repo", "/p/repo/.claude/worktrees", "/p", "/", "/p/repo-featur", ""] {
            expect(place(outside) == nil, outside)
        }
        expect(place("/p/repo-feature/../repo-feature-2/x") == "/p/repo-feature-2")
        expect(CodingWorktreeWatch.place(of: "/anything", among: ["/"]) == nil)
        expect(CodingWorktreeWatch.place(of: "/anything", among: []) == nil)
    }

    // MARK: One chat

    /// One chat alone in the folder: its run makes a worktree and then works in it.
    static func alone(_ root: URL) throws {
        guard let scene = try Scene.make("alone", in: root) else { return }
        let old = scene.add("alone-old")
        scene.start("r1", pid: 100, chat: a.uppercased())
        scene.watch.look()
        // A process of the run in a worktree that was there before the run: nothing, however long it stays.
        scene.world.start(110, under: 100, in: old)
        scene.look(3)
        expect(scene.lines().isEmpty && scene.said.all.isEmpty, "\(scene.said.all)")

        let feature = scene.add("alone-feature")
        // Noticed, and nobody seen in it: the timing alone shows nothing.
        scene.watch.look()
        expect(scene.lines().isEmpty)
        expect(scene.said.all.count == 1 && scene.said.all[0].contains("alone-feature") && scene.said.all[0].contains("1 chat had a run"), "\(scene.said.all)")
        // The run's own process is in the folder, and so is a command it starts there.
        scene.world.start(120, under: 100, in: scene.folder)
        scene.look(3)
        expect(scene.lines().isEmpty)
        // A command two steps down, in a folder inside the new worktree: found at one look, then at a second.
        try FileManager.default.createDirectory(atPath: feature + "/apps/web", withIntermediateDirectories: true)
        scene.world.start(121, under: 120, in: feature + "/apps/web")
        scene.watch.look()
        expect(scene.lines().isEmpty)
        scene.watch.look()
        expect(scene.listed(a) == [["name": "alone-feature", "branch": "alone-feature"]], "\(scene.listed(a))")
        let lines = scene.lines()
        expect(lines.count == 1, "\(lines)")
        expect(lines[0]["seen"] as? Bool == true && lines[0]["worktree"] as? String == feature, "\(lines)")
        // The line says which worktree it is about: when git made its entry for it.
        expect(lines[0]["made"] as? String == CodingWorktrees.made(feature, of: scene.folder, personHome: scene.home), "\(lines)")
        expect((lines[0]["made"] as? String).map { $0.split(separator: ".").map(\.count) == [10, 9] } == true, "\(lines)")
        expect(lines[0]["folder"] as? String == scene.folder && lines[0]["agent"] as? String == "cody" && lines[0]["chat"] as? String == a, "\(lines)")
        // Another chat, and another agent's chat of the same id: not theirs.
        expect(scene.names(b).isEmpty && scene.names(a, agent: "ada").isEmpty)
        // Seen again, and after the run has ended: written once, and it stays.
        scene.watch.look()
        scene.end("r1", pid: 100)
        expect(scene.lines().count == 1 && scene.names(a) == ["alone-feature"])
        // The log names the worktree's folder, never where it is.
        expect(scene.said.all.count == 2 && !scene.said.all.contains { $0.contains("/") }, "\(scene.said.all)")
        // A run no longer known ends: nothing happens.
        scene.watch.ended(id: "r1")
        scene.watch.ended(id: "never")
        scene.watch.look()
    }

    /// Processes in the new worktree that are not the run's.
    static func strangers(_ root: URL) throws {
        guard let scene = try Scene.make("strangers", in: root) else { return }
        scene.start("r1", pid: 100, chat: a)
        let feature = scene.add("strangers-feature")
        scene.watch.look()
        // The person's own terminal, or another app: no run of ours started it.
        scene.world.start(500, under: 1, in: feature)
        scene.world.start(501, under: 500, in: feature)
        // A server the run started in a session of its own: its parent has ended, so it is launchd's now.
        scene.world.start(130, under: 1, in: feature)
        // A process of the run whose working directory cannot be read.
        scene.world.start(131, under: 100, in: nil)
        for _ in 0..<3 { scene.watch.look() }
        expect(scene.lines().isEmpty)
        // And a chat that has no run going at all gets nothing from somebody working there.
        scene.end("r1", pid: 100)
        scene.world.start(140, under: 100, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
    }

    /// A process number is given out again: between two looks, and between two reads of one look.
    static func numbersGivenOutAgain(_ root: URL) throws {
        guard let scene = try Scene.make("numbers", in: root) else { return }
        scene.start("r1", pid: 100, chat: a)
        let feature = scene.add("numbers-feature")
        scene.watch.look()

        // The parent's number names a process started after its "child": not the run's.
        scene.world.start(140, under: 100, at: 900_000)
        scene.world.start(141, under: 140, at: 141_000, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
        scene.world.end(140)
        scene.world.end(141)

        // The run's own number names another process now (the run has ended,
        // and nobody has said so yet): what sits under it is not the run's.
        scene.world.start(100, under: 1, at: 777_000, in: scene.folder)
        scene.world.start(150, under: 100, at: 778_000, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
        scene.world.end(150)
        scene.world.start(100, under: 1, at: 100_000, in: scene.folder)

        // The run is found there at one look: one more would write it down.
        scene.world.start(159, under: 100, in: feature)
        scene.watch.look()
        scene.world.end(159)
        expect(scene.lines().isEmpty)
        // Between the list of processes and the read of its working
        // directory, the process ended and its number went to another, which
        // sits in the worktree: the directory read is not the run's process's,
        // and this look is not that one more.
        scene.world.start(160, under: 100, in: feature)
        scene.world.givenOut(160, under: 1, at: 999_000, in: feature)
        scene.watch.look()
        expect(scene.lines().isEmpty, "\(scene.lines())")
        // At the next looks it is in the list as what it is: nobody's.
        scene.look(3)
        expect(scene.lines().isEmpty)

        // The same scene does see a process that is the run's.
        scene.world.start(170, under: 100, in: feature)
        scene.watch.look()
        expect(scene.names(a) == ["numbers-feature"])
    }

    // MARK: More than one chat

    /// Two chats going in the folder when the worktree appears: one seen in
    /// it is shown it, both seen in it and neither is, for good.
    static func twoChats(_ root: URL) throws {
        guard let scene = try Scene.make("two", in: root) else { return }
        scene.start("a1", pid: 100, agent: "cody", chat: a)
        // A second run of the same chat is the same chat.
        scene.start("a2", pid: 110, agent: "cody", chat: a)
        scene.start("b1", pid: 200, agent: "ada", chat: b, for: scene.folder)
        let feature = scene.add("two-feature")
        scene.watch.look()
        expect(scene.said.all.last?.contains("2 chats had runs") == true, "\(scene.said.all)")

        // Both runs of the one chat are there at one look: that is one look.
        scene.world.start(101, under: 100, in: feature)
        scene.world.start(111, under: 110, in: feature)
        scene.watch.look()
        expect(scene.lines().isEmpty)
        scene.watch.look()
        expect(scene.names(a) == ["two-feature"] && scene.names(b, agent: "ada").isEmpty)
        scene.watch.look()
        expect(scene.lines().count == 1)

        // The other chat's run is seen there too: it is no longer clear whose it is.
        scene.world.start(201, under: 200, in: feature)
        scene.watch.look()
        expect(scene.lines().isEmpty && scene.names(a).isEmpty && scene.names(b, agent: "ada").isEmpty, "\(scene.lines())")
        expect(scene.said.all.last?.contains("shown for none") == true, "\(scene.said.all)")
        // For good: with the other gone again, with every run ended, and in a later run.
        scene.world.end(201)
        scene.watch.look()
        expect(scene.lines().isEmpty)
        scene.end("a1", pid: 100)
        scene.end("a2", pid: 110)
        scene.end("b1", pid: 200)
        scene.start("a3", pid: 300, chat: a)
        scene.world.start(301, under: 300, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)

        // Both seen at the same look: neither, and nothing is written in between.
        scene.start("b2", pid: 400, agent: "ada", chat: b)
        let second = scene.add("two-second")
        scene.watch.look()
        scene.world.start(302, under: 300, in: second)
        scene.world.start(401, under: 400, in: second)
        scene.look(3)
        expect(scene.lines().isEmpty)
    }

    /// A chat whose run starts after the worktree appeared, before the next
    /// look: it was not going then, so it is never shown it, and its process
    /// there does not make it unclear either.
    static func startedAfterItAppeared(_ root: URL) throws {
        guard let scene = try Scene.make("after", in: root) else { return }
        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("after-feature")
        // No look in between: the start itself looks first.
        scene.start("b1", pid: 200, agent: "ada", chat: b)
        expect(scene.said.all.count == 1 && scene.said.all[0].contains("1 chat had a run"), "\(scene.said.all)")
        scene.world.start(201, under: 200, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
        scene.world.start(101, under: 100, in: feature)
        scene.look()
        expect(scene.names(a) == ["after-feature"] && scene.names(b, agent: "ada").isEmpty)
        scene.watch.look()
        expect(scene.names(a) == ["after-feature"])
    }

    /// A run that makes the worktree and ends before the next look: it is
    /// remembered for its chat, and the chat's next run is seen working in it.
    /// One made while no run was going is nobody's.
    static func endedBeforeTheNextLook(_ root: URL) throws {
        guard let scene = try Scene.make("ended", in: root) else { return }
        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("ended-feature")
        scene.end("a1", pid: 100)
        expect(scene.lines().isEmpty && scene.said.all.count == 1, "\(scene.said.all)")
        // Made while nothing was running: by the person, or anybody.
        let idle = scene.add("ended-idle")

        // Another chat's run later: it was not going when either appeared.
        scene.start("b1", pid: 200, chat: b)
        scene.world.start(201, under: 200, in: feature)
        scene.world.start(202, under: 200, in: idle)
        scene.look(3)
        expect(scene.lines().isEmpty)
        // The first chat's next message.
        scene.start("a2", pid: 300, chat: a)
        scene.world.start(301, under: 300, in: feature)
        scene.world.start(302, under: 300, in: idle)
        scene.look(3)
        expect(scene.names(a) == ["ended-feature"] && scene.names(b).isEmpty, "\(scene.lines())")
        expect(scene.said.all.filter { $0.contains("ended-idle") }.isEmpty)
    }

    /// A run that started in the worktree is the record: seeing the chat in
    /// it changes nothing, and finding it unclear takes nothing away.
    static func startsStay(_ root: URL) throws {
        guard let scene = try Scene.make("starts", in: root) else { return }
        scene.start("a1", pid: 100, chat: a)
        scene.start("b1", pid: 200, chat: b)
        let first = scene.add("starts-first")
        let second = scene.add("starts-second")
        scene.watch.look()
        func line(_ worktree: String, _ chat: String) -> [[String: Any]] {
            scene.lines().filter { $0["worktree"] as? String == worktree && $0["chat"] as? String == chat }
        }

        // The agent opened the first for chat a and a run started in it (CodingRuns.start), then the chat is seen in it.
        CodingWorktrees.record(.init(agent: "cody", chat: a, folder: scene.folder, worktree: first, at: 7), in: scene.ledger)
        scene.world.start(101, under: 100, in: first)
        scene.look(3)
        expect(line(first, a).count == 1 && line(first, a)[0]["seen"] == nil && line(first, a)[0]["at"] as? Double == 7, "\(scene.lines())")
        // The second the other way round: seen first, then a run starts in it.
        scene.world.start(102, under: 100, in: second)
        scene.look()
        expect(line(second, a).count == 1 && line(second, a)[0]["seen"] as? Bool == true)
        CodingWorktrees.record(.init(agent: "cody", chat: a, folder: scene.folder, worktree: second, at: 9), in: scene.ledger)
        expect(line(second, a).count == 1 && line(second, a)[0]["seen"] == nil)

        // The other chat is seen in both: unclear for sightings, and the starts stay.
        scene.world.start(201, under: 200, in: first)
        scene.world.start(202, under: 200, in: second)
        scene.watch.look()
        scene.watch.look()
        expect(scene.names(a) == ["starts-second", "starts-first"] && scene.names(b).isEmpty, "\(scene.lines())")
        expect(scene.lines().count == 2 && !scene.lines().contains { $0["seen"] != nil })
    }

    // MARK: Paths and repositories

    /// A worktree inside the checkout, two with names that start alike, and a folder picked through a symlink.
    static func insideAndBeside(_ root: URL) throws {
        guard let scene = try Scene.make("places", in: root) else { return }
        let link = scene.base.appendingPathComponent("link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: scene.repo)
        scene.start("a1", pid: 100, chat: a, for: link.path)
        let inner = scene.add("places-inner", at: ".claude/worktrees/places-inner")
        let short = scene.add("places-feature")
        let long = scene.add("places-feature-2")
        scene.watch.look()
        expect(scene.said.all.count == 3, "\(scene.said.all)")
        // In the checkout, beside the worktree inside it: still the checkout.
        scene.world.start(101, under: 100, in: scene.folder + "/.claude/worktrees")
        scene.look(3)
        expect(scene.lines().isEmpty)
        try FileManager.default.createDirectory(atPath: inner + "/src", withIntermediateDirectories: true)
        scene.world.start(102, under: 100, in: inner + "/src")
        scene.world.start(103, under: 100, in: long)
        scene.look()
        expect(Set(scene.names(a)) == ["places-inner", "places-feature-2"], "\(scene.names(a))")
        expect(!scene.lines().contains { $0["worktree"] as? String == short })
        // Written for the folder as the app keeps it, not as the symlink names it.
        expect(scene.lines().allSatisfy { $0["folder"] as? String == scene.folder })
    }

    /// A worktree of the checkout that the person picked by itself for an
    /// agent: its runs are runs in the same repository.
    static func aWorktreePickedByItself(_ root: URL) throws {
        guard let scene = try Scene.make("picked", in: root) else { return }
        let picked = scene.add("picked-old")
        expect(CodingPolicy.repository(of: picked, home: scene.home) == scene.folder)
        // Only a run started for that worktree is going: the checkout was
        // not picked for it, so it is not looked at.
        scene.start("b1", pid: 200, agent: "ada", chat: b, for: picked)
        let unseen = scene.add("picked-unseen")
        scene.watch.look()
        scene.world.start(201, under: 200, in: unseen)
        scene.look(3)
        expect(scene.lines().isEmpty && scene.said.all.isEmpty, "\(scene.said.all)")

        // A run started for the checkout joins: both chats count for what appears now.
        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("picked-feature")
        scene.watch.look()
        expect(scene.said.all.count == 1 && scene.said.all[0].contains("2 chats had runs"), "\(scene.said.all)")
        // Seen for the worktree's chat alone: written for nobody (it is no worktree of her folder).
        scene.world.start(202, under: 200, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
        // Then for the checkout's chat too: unclear.
        scene.world.start(101, under: 100, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
        // What appeared before the checkout was looked at is nobody's.
        scene.world.start(102, under: 100, in: unseen)
        scene.look(3)
        expect(scene.lines().isEmpty)
        // And one only the checkout's chat is seen in is that chat's.
        let third = scene.add("picked-third")
        scene.watch.look()
        scene.world.start(103, under: 100, in: third)
        scene.look()
        expect(scene.names(a) == ["picked-third"] && scene.listed(b, agent: "ada", picked: picked).isEmpty, "\(scene.lines())")
    }

    /// A new worktree removed before anybody is seen in it, and a folder made again at the same place.
    static func removedAndMadeAgain(_ root: URL) throws {
        guard let scene = try Scene.make("gone", in: root) else { return }
        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("gone-feature")
        scene.watch.look()
        scene.remove(feature)
        scene.watch.look()
        scene.world.start(101, under: 100, in: feature)
        scene.look(3)
        expect(scene.lines().isEmpty)
        scene.end("a1", pid: 100)

        // Made again while only another chat is going: that chat's, not the first's.
        scene.start("b1", pid: 200, chat: b)
        let again = scene.add("gone-feature", branch: "gone-again")
        expect(again == feature)
        scene.watch.look()
        scene.start("a2", pid: 300, chat: a)
        scene.world.start(301, under: 300, in: again)
        scene.look(3)
        expect(scene.lines().isEmpty)
        scene.world.start(201, under: 200, in: again)
        scene.look()
        expect(scene.names(b) == ["gone-feature"] && scene.names(a).isEmpty, "\(scene.lines())")
    }

    /// A worktree the chat was seen in is removed, and another is made at the
    /// same place: the chat was never seen in that one. Each chat is shown
    /// only the worktree its own run was seen in, not what stands there now.
    static func anotherAtTheSamePlace(_ root: URL) throws {
        guard let scene = try Scene.make("again", in: root) else { return }
        func mine(_ chat: String) -> [[String: Any]] {
            scene.lines().filter { $0["chat"] as? String == chat }
        }
        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("again-feature")
        scene.watch.look()
        scene.world.start(101, under: 100, in: feature)
        scene.look()
        expect(scene.listed(a) == [["name": "again-feature", "branch": "again-feature"]], "\(scene.listed(a))")
        scene.world.end(101)

        // Removed: no longer shown. The line is not taken out for that.
        scene.remove(feature)
        scene.watch.look()
        expect(scene.names(a).isEmpty && mine(a).count == 1)
        scene.end("a1", pid: 100)
        // Made again at the same place while no run is going, by the person or anybody.
        expect(scene.add("again-feature", branch: "again-second") == feature)
        expect(scene.names(a).isEmpty, "\(scene.listed(a))")

        // Made a third time while another chat's run is going, and that chat is seen in it.
        scene.remove(feature)
        scene.start("b1", pid: 200, chat: b)
        expect(scene.add("again-feature", branch: "again-third") == feature)
        scene.watch.look()
        scene.world.start(201, under: 200, in: feature)
        scene.look()
        expect(scene.listed(b) == [["name": "again-feature", "branch": "again-third"]], "\(scene.listed(b))")
        expect(scene.names(a).isEmpty, "\(scene.listed(a))")
        scene.world.end(201)

        // A fourth, while the first chat has a run going again, and it is seen
        // in it: its old line does not stand in the way, and is not kept twice.
        scene.start("a2", pid: 300, chat: a)
        scene.remove(feature)
        expect(scene.add("again-feature", branch: "again-fourth") == feature)
        scene.watch.look()
        scene.world.start(301, under: 300, in: feature)
        scene.look()
        expect(scene.listed(a) == [["name": "again-feature", "branch": "again-fourth"]], "\(scene.listed(a))")
        expect(scene.names(b).isEmpty, "\(scene.listed(b))")
        expect(mine(a).count == 1 && mine(a)[0]["seen"] as? Bool == true, "\(mine(a))")
    }

    /// One look that lands on a command of a chat's run in the new worktree
    /// (a `git -C <worktree> status` from a chat that only looks into it) is
    /// not yet working there. A second look is, however much later. Another
    /// chat seen there, even once, makes it unclear.
    static func oneLookIsNotEnough(_ root: URL) throws {
        guard let scene = try Scene.make("once", in: root) else { return }
        expect(CodingWorktreeWatch.looksNeeded == 2)
        scene.start("a1", pid: 100, chat: a)
        scene.start("b1", pid: 200, chat: b)
        let feature = scene.add("once-feature")
        scene.watch.look()
        scene.world.start(101, under: 100, in: feature)
        scene.watch.look()
        scene.world.end(101)
        scene.look(3)
        expect(scene.lines().isEmpty, "\(scene.lines())")
        // Another command of that chat's run, found there by a later look.
        scene.world.start(102, under: 100, in: feature)
        scene.watch.look()
        expect(scene.names(a) == ["once-feature"] && scene.names(b).isEmpty, "\(scene.lines())")

        // Two processes of one chat at one look are one look.
        let second = scene.add("once-second")
        scene.watch.look()
        scene.world.start(103, under: 100, in: second)
        scene.world.start(104, under: 100, in: second)
        scene.watch.look()
        scene.world.end(103)
        scene.world.end(104)
        scene.look(3)
        expect(scene.names(a) == ["once-feature"], "\(scene.names(a))")

        // One look each for two chats, at different looks: unclear, whatever is seen afterwards.
        let third = scene.add("once-third")
        scene.watch.look()
        scene.world.start(105, under: 100, in: third)
        scene.watch.look()
        scene.world.end(105)
        scene.world.start(201, under: 200, in: third)
        scene.watch.look()
        scene.world.end(201)
        scene.world.start(106, under: 100, in: third)
        scene.look(3)
        expect(!scene.lines().contains { $0["worktree"] as? String == third }, "\(scene.lines())")
    }

    /// git's pointer for a worktree cannot be read at one look (git writing
    /// it again, a disk away for a moment): the worktree is the one it was.
    /// One that was there before is not new for that, one that is unclear
    /// stays unclear, and one a chat was seen in once keeps that.
    static func unreadableForOneLook(_ root: URL) throws {
        guard let scene = try Scene.make("blink", in: root) else { return }
        _ = scene.add("blink-old")
        let old = scene.base.appendingPathComponent("blink-old").path
        scene.start("a1", pid: 100, chat: a)
        scene.start("b1", pid: 200, chat: b)
        scene.world.start(101, under: 100, in: old)
        scene.watch.look()
        try scene.blink("blink-old")
        scene.look(3)
        expect(scene.lines().isEmpty && scene.said.all.isEmpty, "\(scene.said.all)")

        let unclear = scene.add("blink-unclear")
        scene.watch.look()
        scene.world.start(102, under: 100, in: unclear)
        scene.world.start(201, under: 200, in: unclear)
        scene.watch.look()
        scene.world.end(201)
        try scene.blink("blink-unclear")
        scene.look(3)
        expect(scene.lines().isEmpty, "\(scene.lines())")
        expect(scene.said.all.filter { $0.contains("appeared") }.count == 1, "\(scene.said.all)")

        let once = scene.add("blink-once")
        scene.watch.look()
        scene.world.start(103, under: 100, in: once)
        scene.watch.look()
        expect(scene.names(a).isEmpty)
        try scene.blink("blink-once")
        expect(scene.names(a) == ["blink-once"], "\(scene.lines()) \(scene.said.all)")
        expect(scene.said.all.filter { $0.contains("appeared") }.count == 2, "\(scene.said.all)")
    }

    /// `git worktree add` caught halfway: the repository's side is written
    /// first. It is a worktree, and new, only once both sides say so.
    static func halfMade(_ root: URL) throws {
        guard let scene = try Scene.make("half", in: root) else { return }
        scene.start("a1", pid: 100, chat: a)
        let half = scene.base.appendingPathComponent("half-made")
        let entry = scene.repo.appendingPathComponent(".git/worktrees/half")
        try FileManager.default.createDirectory(at: half, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: entry, withIntermediateDirectories: true)
        try Data((half.path + "/.git\n").utf8).write(to: entry.appendingPathComponent("gitdir"))
        scene.world.start(101, under: 100, in: half.path)
        scene.look(3)
        expect(scene.lines().isEmpty && scene.said.all.isEmpty)
        try Data("gitdir: \(scene.folder)/.git/worktrees/half\n".utf8).write(to: half.appendingPathComponent(".git"))
        try Data("ref: refs/heads/half\n".utf8).write(to: entry.appendingPathComponent("HEAD"))
        scene.look()
        expect(scene.listed(a) == [["name": "half-made", "branch": "half"]], "\(scene.listed(a)) \(scene.said.all)")
    }

    /// A run that came with no chat (an older agent computer sends none):
    /// nothing is written for it, and it still counts as somebody else.
    static func aRunWithNoChat(_ root: URL) throws {
        guard let scene = try Scene.make("nochat", in: root) else { return }
        scene.start("x1", pid: 200, chat: nil)
        scene.start("x2", pid: 210, chat: "not-a-chat")
        let lonely = scene.add("nochat-lonely")
        scene.watch.look()
        scene.world.start(201, under: 200, in: lonely)
        scene.look(3)
        expect(scene.lines().isEmpty)
        expect(!scene.said.all.contains { $0.contains("written down") }, "\(scene.said.all)")

        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("nochat-feature")
        let shared = scene.add("nochat-shared")
        scene.watch.look()
        expect(scene.said.all.last?.contains("3 chats had runs") == true, "\(scene.said.all)")
        // Only the chat is seen in one: its own. The run with no chat is seen in the other too: unclear.
        scene.world.start(101, under: 100, in: feature)
        scene.world.start(102, under: 100, in: shared)
        scene.world.start(211, under: 210, in: shared)
        scene.look(3)
        expect(scene.names(a) == ["nochat-feature"] && scene.lines().count == 1, "\(scene.lines())")
    }

    // MARK: At once, by itself, and for real

    /// Runs starting and ending, looks and reads of the list from many
    /// threads at once: nothing breaks, the file stays a list, and the watch
    /// still works afterwards.
    static func manyAtOnce(_ root: URL) throws {
        guard let scene = try Scene.make("storm", in: root) else { return }
        scene.start("steady", pid: 50, chat: a)
        DispatchQueue.concurrentPerform(iterations: 400) { index in
            let slot = index % 16
            let pid = pid_t(1_000 + slot * 10)
            switch index % 5 {
            case 0: scene.start("run-\(slot)", pid: pid, agent: slot % 2 == 0 ? "cody" : "ada", chat: slot % 3 == 0 ? a : b)
            case 1: scene.watch.look()
            case 2: scene.end("run-\(slot)", pid: pid)
            case 3: scene.world.start(pid + 1, under: pid, in: scene.folder)
            default: _ = scene.listed(a)
            }
            if index == 200 { _ = scene.add("storm-new") }
        }
        for slot in 0..<16 { scene.end("run-\(slot)", pid: pid_t(1_000 + slot * 10)) }
        // Whatever order that ran in, nobody was in the new worktree: nothing is written.
        scene.watch.look()
        expect(scene.lines().isEmpty, "\(scene.lines())")
        // And the run that was going all along is still seen.
        let feature = scene.add("storm-feature")
        scene.watch.look()
        scene.world.start(51, under: 50, in: feature)
        scene.look()
        expect(scene.names(a) == ["storm-feature"], "\(scene.lines()) \(scene.said.all)")
    }

    static func wait(_ seconds: TimeInterval, until done: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if done() { return true }
            Thread.sleep(forTimeInterval: 0.02)
        }
        return done()
    }

    /// Nobody calls `look()`: it looks by itself while a run is going, and not after.
    static func byItself(_ root: URL) throws {
        guard let scene = try Scene.make("timer", in: root, every: 0.05) else { return }
        scene.start("a1", pid: 100, chat: a)
        let feature = scene.add("timer-feature")
        scene.world.start(101, under: 100, in: feature)
        expect(wait(5) { scene.names(a) == ["timer-feature"] }, "\(scene.said.all)")
        scene.end("a1", pid: 100)
        _ = scene.add("timer-later")
        Thread.sleep(forTimeInterval: 0.4)
        expect(!scene.said.all.contains { $0.contains("timer-later") }, "\(scene.said.all)")
        // The next run starts it looking again, with what is there now as what was there before it.
        scene.start("a2", pid: 300, chat: a)
        let next = scene.add("timer-next")
        scene.world.start(301, under: 300, in: next)
        expect(wait(5) { scene.names(a) == ["timer-next", "timer-feature"] }, "\(scene.names(a)) \(scene.said.all)")
        scene.end("a2", pid: 300)
    }

    /// Real processes, read from this Mac as the app reads them: a shell
    /// standing in for the coding tool stays in the folder and starts a
    /// command in the new worktree; a process nobody's run started sits in
    /// another new worktree.
    static func realProcesses(_ root: URL) throws {
        guard let scene = try Scene.make("real", in: root, real: true) else { return }
        let planned = scene.base.appendingPathComponent("real-feature").path
        let run = Process()
        run.executableURL = URL(fileURLWithPath: "/bin/sh")
        // Waits for a line, then runs a command two steps down, in the worktree. It never leaves the folder itself.
        run.arguments = ["-c", "read go; (cd \"$1\" && /bin/sh -c '/bin/sleep 30; :'); :", "sh", planned]
        run.currentDirectoryURL = scene.repo
        let go = Pipe()
        run.standardInput = go
        run.standardOutput = FileHandle.nullDevice
        run.standardError = FileHandle.nullDevice
        try run.run()
        let stranger = Process()
        defer {
            // The shell and everything under it, deepest first, and the stranger.
            let startedAt = MacServers.process(run.processIdentifier)?.startedAt ?? -1
            for process in CodingWorktreeWatch.family(of: run.processIdentifier, startedAt: startedAt, in: MacServers.processTable()).reversed() {
                kill(process.pid, SIGKILL)
            }
            if stranger.isRunning { stranger.terminate() }
        }
        scene.watch.started(id: "real", pid: run.processIdentifier, agent: "cody", chat: a, folder: scene.repo.path, file: scene.ledger)
        expect(MacServers.workingDirectory(run.processIdentifier).map { MacServers.isInside($0, scene.folder) } == true)

        let feature = scene.add("real-feature")
        let other = scene.add("real-other")
        expect(feature == CodingPolicy.canonical(planned))
        scene.watch.look()
        expect(scene.said.all.count == 2 && scene.lines().isEmpty, "\(scene.said.all)")
        stranger.executableURL = URL(fileURLWithPath: "/bin/sleep")
        stranger.arguments = ["30"]
        stranger.currentDirectoryURL = URL(fileURLWithPath: other)
        try stranger.run()
        go.fileHandleForWriting.write(Data("go\n".utf8))

        expect(wait(10) { scene.watch.look(); return scene.names(a) == ["real-feature"] }, "\(scene.lines()) \(scene.said.all)")
        // The stranger has been there all along, and is still nobody's.
        expect(MacServers.workingDirectory(stranger.processIdentifier).map { MacServers.isInside($0, other) } == true)
        for _ in 0..<5 { scene.watch.look() }
        expect(scene.names(a) == ["real-feature"] && scene.lines().count == 1, "\(scene.lines())")
        // The run's own process never left the folder.
        expect(MacServers.workingDirectory(run.processIdentifier).map { CodingWorktreeWatch.place(of: $0, among: [feature, other]) == nil } == true)
    }
}
