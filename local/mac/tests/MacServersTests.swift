import Foundation

/// Run with the sources it needs, and stand-ins for the VM tool's `Home` and `VMError`:
/// swiftc local/mac/vm/Sources/agentos-vm/{MacServers,Network,Preview,CodingPolicy}.swift \
///   local/mac/tests/MacServersTests.swift -o /tmp/check-mac-servers && /tmp/check-mac-servers
struct Home: Sendable {
    let root: URL
    var codingFolders: URL { root.appendingPathComponent("coding-folders.json") }
}

struct VMError: Error {
    init(_ description: String) {}
}

@main
enum MacServersTests {
    static func main() throws {
        // Started again by the tests below, as a process to look at.
        if fixture(CommandLine.arguments) { return }
        // `lsof -F pn`: a process line, then a descriptor and a name line per socket.
        let text = "p501\nf13\nn*:3000\nf14\nn127.0.0.1:5173\np502\nf9\nn[::1]:5174\nf10\nn[::1]:5174\nnbad\n"
        let found = MacServers.parseListeners(text)
        precondition(found == [
            MacServers.Listener(pid: 501, port: 3000, address: "*"),
            MacServers.Listener(pid: 501, port: 5173, address: "127.0.0.1"),
            MacServers.Listener(pid: 502, port: 5174, address: "[::1]"),
        ], "\(found)")
        precondition(MacServers.parseListeners("").isEmpty)

        // IPv4's loopback when the server listens there or everywhere; IPv6's otherwise.
        precondition(MacServers.connectAddress(["*"]) == "127.0.0.1")
        precondition(MacServers.connectAddress(["127.0.0.1"]) == "127.0.0.1")
        precondition(MacServers.connectAddress(["[::1]"]) == "::1")

        // A server runs from the folder, or from inside it; a neighbour with a longer name does not.
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("mac-servers-\(getpid())")
        let project = base.appendingPathComponent("site")
        let inside = project.appendingPathComponent("apps/web")
        let neighbour = base.appendingPathComponent("site-old")
        for folder in [inside, neighbour] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        defer { try? FileManager.default.removeItem(at: base) }
        precondition(MacServers.isInside(project.path, project.path))
        precondition(MacServers.isInside(inside.path, project.path))
        precondition(!MacServers.isInside(neighbour.path, project.path))
        precondition(!MacServers.isInside(base.path, project.path))
        // Through a symlink, as /tmp is to /private/tmp.
        let link = base.appendingPathComponent("link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: project)
        precondition(MacServers.isInside(inside.path, link.path))
        // Never the whole disk.
        precondition(!MacServers.isInside(inside.path, "/"))

        // This process's own working directory, as the kernel has it.
        let here = FileManager.default.currentDirectoryPath
        precondition(MacServers.workingDirectory(getpid()).map { MacServers.isInside($0, here) } == true)
        precondition(MacServers.workingDirectory(-1) == nil)

        try stopping(project: project, inside: inside, neighbour: neighbour)
        processes()
        argumentBytes()
        marksFromInFront(project: project, neighbour: neighbour)
        launchdJobs()
        try realServers(base: base, project: project, neighbour: neighbour)

        print("mac servers: ok (\(checks) checks on argument bytes, marks, launchd jobs and real servers)")
    }

    /// What Stop ends: the server, what it started, and the commands that only run it.
    static func stopping(project: URL, inside: URL, neighbour: URL) throws {
        typealias Proc = MacServers.Proc
        let folders = [project.path]
        func proc(_ pid: pid_t, _ parent: pid_t, _ group: pid_t) -> Proc {
            Proc(pid: pid, parent: parent, group: group, startedAt: Int64(pid) * 1000)
        }
        func targets(
            _ listener: pid_t, _ table: [Proc], protected: Set<pid_t> = [],
            cwd: [pid_t: String] = [:], argv: [pid_t: [String]] = [:]
        ) -> [pid_t] {
            MacServers.stopTargets(
                listener: listener, table: table, folders: folders, protected: protected,
                directory: { cwd[$0] ?? project.path }, arguments: { argv[$0] ?? ["node"] })
        }

        // A coding tool ran `pnpm dev` in a group of its own: zsh -c (300) > pnpm (301) >
        // next dev (302) > the server (303) > a worker (304). All of it goes, deepest first,
        // and the coding tool (200) that started it stays: another group.
        let ownGroup = [
            proc(1, 0, 1), proc(100, 1, 100), proc(200, 100, 200),
            proc(300, 200, 300), proc(301, 300, 300), proc(302, 301, 300), proc(303, 302, 300), proc(304, 303, 300),
        ]
        precondition(targets(303, ownGroup) == [304, 303, 302, 301, 300], "\(targets(303, ownGroup))")

        // The same without a group of its own: everything is in the coding run's group.
        // The run itself is protected, and is recognised by its command line too.
        let sameGroup = [
            proc(1, 0, 1), proc(200, 1, 200),
            proc(300, 200, 200), proc(301, 300, 200), proc(303, 301, 200),
        ]
        precondition(targets(303, sameGroup, protected: [200]) == [303, 301, 300])
        precondition(targets(303, sameGroup, argv: [200: ["/Users/me/.local/bin/claude", "-p"]]) == [303, 301, 300])
        precondition(targets(303, sameGroup, argv: [200: ["node", "/opt/homebrew/bin/codex", "exec"]]) == [303, 301, 300])

        // Typed in a terminal: the shell (400) gave the command its own group, and stays.
        let terminal = [proc(1, 0, 1), proc(400, 1, 400), proc(401, 400, 401), proc(402, 401, 401)]
        precondition(targets(402, terminal) == [402, 401])

        // A parent with something else running under it stays, and so does everything above it.
        let busy = [
            proc(1, 0, 1), proc(500, 1, 500), proc(501, 500, 500), proc(502, 501, 500), proc(503, 501, 500),
        ]
        precondition(targets(502, busy) == [502])

        // A parent that runs from somewhere else (not the agent's folder) stays.
        precondition(targets(303, ownGroup, cwd: [301: neighbour.path]) == [304, 303, 302])
        // From inside the folder counts as the folder.
        precondition(targets(303, ownGroup, cwd: [301: inside.path]) == [304, 303, 302, 301, 300])

        // Started detached, as its own session: its parent is the system (1), which is never ended.
        let detached = [proc(1, 0, 1), proc(600, 1, 600), proc(601, 600, 600)]
        precondition(targets(601, detached) == [601, 600])

        // Never the coding tool itself, however it listens; never a protected process; nothing unknown.
        precondition(targets(200, sameGroup, argv: [200: ["claude"]]).isEmpty)
        precondition(targets(303, sameGroup, protected: [303]).isEmpty)
        precondition(targets(999, sameGroup).isEmpty)
        precondition(targets(1, sameGroup).isEmpty)
        // A protected process under the server is left out with what it started.
        precondition(targets(303, ownGroup, protected: [304]) == [303, 302, 301, 300])

        precondition(MacServers.isCodingTool(["claude", "-p"]))
        precondition(MacServers.isCodingTool(["/usr/local/bin/node", "/usr/local/bin/codex", "exec"]))
        precondition(!MacServers.isCodingTool(["node", "server.js", "claude"]))
        precondition(!MacServers.isCodingTool(["pnpm", "dev"]))
        precondition(!MacServers.isCodingTool([]))
    }

    /// Reading a process: its arguments and environment, and the mark a coding run leaves.
    static func processes() {
        // KERN_PROCARGS2: the count, the program's path, padding, the arguments, the environment.
        var bytes: [UInt8] = [3, 0, 0, 0]
        bytes += Array("/usr/local/bin/node".utf8) + [0, 0, 0, 0]
        for argument in ["node", "", "server.js"] { bytes += Array(argument.utf8) + [0] }
        for entry in ["PATH=/usr/bin", "AGENT_OS_CODING_RUN=cody", "EMPTY="] { bytes += Array(entry.utf8) + [0] }
        bytes += [0, 0, 0]
        let parsed = MacServers.parseProcessArguments(bytes)
        precondition(parsed?.arguments == ["node", "", "server.js"], "\(String(describing: parsed))")
        precondition(parsed?.environment == ["PATH=/usr/bin", "AGENT_OS_CODING_RUN=cody", "EMPTY="])
        precondition(MacServers.parseProcessArguments([1, 0]) == nil)

        precondition(MacServers.codingRunAgent(parsed?.environment ?? []) == "cody")
        precondition(MacServers.codingRunAgent(["PATH=/usr/bin"]) == nil)
        precondition(MacServers.codingRunAgent(["AGENT_OS_CODING_RUN="]) == nil)
        precondition(MacServers.codingRunAgent(["NOT_AGENT_OS_CODING_RUN=cody"]) == nil)

        let chat = "0E59402D-217F-49D0-AEE2-35254FF858C2"
        precondition(MacServers.codingRunChat(["AGENT_OS_CODING_RUN=cody", "AGENT_OS_CODING_CHAT=\(chat)"]) == chat.lowercased())
        precondition(MacServers.codingRunChat(["AGENT_OS_CODING_RUN=cody"]) == nil)
        precondition(MacServers.codingRunChat(["AGENT_OS_CODING_CHAT="]) == nil)
        precondition(MacServers.codingRunChat(["AGENT_OS_CODING_CHAT=not-a-chat"]) == nil)
        precondition(MacServers.codingRunChat(["AGENT_OS_CODING_CHAT=\(chat)x"]) == nil)
        precondition(MacServers.isChatId(chat) && !MacServers.isChatId("0e59402d217f49d0aee235254ff858c2"))

        // This process, as the kernel has it: in the table, with a parent and a start time.
        let own = MacServers.process(getpid())
        precondition(own?.parent == getppid() && own?.group == getpgrp())
        precondition((own?.startedAt ?? 0) > 1_700_000_000_000 && (own?.startedAt ?? 0) <= Int64(Date().timeIntervalSince1970 * 1000))
        precondition(MacServers.processTable().contains { $0.pid == getpid() })
        precondition(MacServers.process(-1) == nil)
        let arguments = MacServers.processArguments(getpid())
        precondition(arguments?.arguments.first == CommandLine.arguments.first, "\(String(describing: arguments?.arguments))")
        precondition(arguments?.environment?.contains { $0.hasPrefix("PATH=") } == true)

        // A process started with the mark says so. This test itself is started again for
        // it: macOS keeps the environment of its own programs (/bin/sh, /bin/sleep) to
        // itself, so one of those would say nothing whatever it was started with.
        let child = Process()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        child.arguments = ["--wait"]
        child.environment = ["PATH": "/usr/bin:/bin", MacServers.codingRunMark: "ada"]
        try? child.run()
        defer { child.terminate() }
        Thread.sleep(forTimeInterval: 0.5)
        let marked = MacServers.processArguments(child.processIdentifier)
        precondition(marked?.arguments.last == "--wait", "\(String(describing: marked?.arguments))")
        precondition(MacServers.codingRunAgent(marked?.environment ?? []) == "ada")
        precondition(MacServers.processTable().contains { $0.pid == child.processIdentifier && $0.parent == getpid() })
    }

    static var checks = 0

    static func check(_ holds: @autoclosure () -> Bool, _ what: @autoclosure () -> String, line: UInt = #line) {
        checks += 1
        precondition(holds(), "line \(line): \(what())")
    }

    // MARK: the bytes a process's arguments and environment come in

    /// `KERN_PROCARGS2` as measured on macOS 27.2: the count, the program's path, zero
    /// bytes, then these pieces. A string is followed by one zero byte; a number is that
    /// many zero bytes more.
    static func bytes(count: Int32, _ pieces: [Any]) -> [UInt8] {
        var bytes = withUnsafeBytes(of: count) { Array($0) }
        bytes += Array("/usr/local/bin/node".utf8) + [UInt8](repeating: 0, count: 8)
        for piece in pieces {
            if let text = piece as? String { bytes += Array(text.utf8) + [0] }
            if let zeros = piece as? Int { bytes += [UInt8](repeating: 0, count: zeros) }
        }
        return bytes
    }

    /// What the system adds after the environment, for itself.
    static let systems: [Any] = [
        "ptr_munge=", 19, "main_stack=", 43, "executable_file=0x1a01000012,0x1b5d3c", "dyld_file=0x1a01000012,0xfffffff0009a2b3",
        "executable_cdhash=0c64a2da4e7b9f0e8c1f6f1d3b5a7c9e0f2a4b6c", "th_port=", 6, "security_config=0x0", 8,
    ]

    static func argumentBytes() {
        let chat = "0e59402d-217f-49d0-aee2-35254ff858c2"
        let environment = ["PATH=/usr/bin:/bin", "AGENT_OS_CODING_RUN=ada", "AGENT_OS_CODING_CHAT=\(chat)", "HOME=/Users/me"]
        let marks = MacServers.RunMarks(agent: "ada", chat: chat)
        func parse(_ count: Int32, _ pieces: [Any]) -> (arguments: [String], environment: [String]?)? {
            MacServers.parseProcessArguments(bytes(count: count, pieces))
        }

        // An ordinary process: its arguments, its environment, then zero bytes and the system's
        // own strings, which are not its environment.
        let plain = parse(5, ["node", "-e", "setTimeout(()=>{},15000)", "arg-one", "arg-two"] + environment + [102] + systems)
        check(plain?.arguments == ["node", "-e", "setTimeout(()=>{},15000)", "arg-one", "arg-two"], "\(String(describing: plain?.arguments))")
        check(plain?.environment == environment, "an ordinary process's environment, and nothing after it")
        check(MacServers.runMarks(in: plain?.environment ?? []) == marks, "with the run's marks")

        // Next.js's server: `process.title = "next-server (v16.1.6)"` wrote the name over the
        // arguments and zero bytes over the rest of their room. Where the environment starts
        // is not known, so none is given: not the right one by luck, not a wrong one.
        let named = parse(5, ["next-server (v16.1.6)", 94] + environment + [104] + systems)
        check(named?.arguments == ["next-server (v16.1.6)", "", "", "", ""], "\(String(describing: named?.arguments))")
        check(named != nil && named?.environment == nil, "a process that named itself: its environment is not known")

        // The same with no environment at all: what follows the zeros is the system's own.
        let bare = parse(4, ["next-server (v16.1.6)", 191] + systems)
        check(bare != nil && bare?.environment == nil, "the system's own strings are never taken for an environment")

        // A name that reads like a mark is an argument, and the argument it wiped is gone.
        let forged = parse(4, ["AGENT_OS_CODING_RUN=forged", 109, "PATH=/usr/bin:/bin", 108] + systems)
        check(forged?.arguments.first == "AGENT_OS_CODING_RUN=forged" && forged?.environment == nil, "a name is never a mark")

        // A name written over the first argument only: the other arguments still stand after
        // the zeros, one of them reading like a mark. They are not the environment.
        let standing = parse(3, ["x", 9, "server.js", "AGENT_OS_CODING_RUN=evil", "PATH=/usr/bin:/bin", 102] + systems)
        check(standing != nil && standing?.environment == nil, "arguments left standing are not an environment")

        // An argument that reads like a mark, in an ordinary process: an argument.
        let argument = parse(3, ["node", "server.js", "AGENT_OS_CODING_RUN=evil", "PATH=/usr/bin:/bin", "HOME=/Users/me", 102] + systems)
        check(argument?.environment == ["PATH=/usr/bin:/bin", "HOME=/Users/me"], "\(String(describing: argument?.environment))")
        check(MacServers.runMarks(in: argument?.environment ?? []) == nil, "an argument is never a mark")

        // A name as long as the arguments' room: no zero bytes are left, and the count runs
        // into the environment. Entries are lost to the arguments, and none is invented.
        let long = parse(4, [String(repeating: "T", count: 30)] + environment + [102] + systems)
        check(long?.environment == ["HOME=/Users/me"], "\(String(describing: long?.environment))")

        // Empty arguments are arguments: with something after them the environment is known.
        let empty = parse(3, ["node", "", "server.js"] + environment + [102] + systems)
        check(empty?.arguments == ["node", "", "server.js"] && empty?.environment == environment, "an empty argument in the middle")
        let emptyLast = parse(3, ["serve", "", ""] + environment + [102] + systems)
        check(emptyLast?.arguments == ["serve", "", ""] && emptyLast?.environment == environment, "empty arguments at the end")
        // With no environment after them, the bytes are the same as a process that named itself.
        let emptyOnly = parse(3, ["serve", "", "", 104] + systems)
        check(emptyOnly != nil && emptyOnly?.environment == nil, "empty arguments and no environment: not known")
        // An empty environment after real arguments is known to be empty.
        let noEnvironment = parse(3, ["node", "-e", "setTimeout(()=>{},15000)", 104] + systems)
        check(noEnvironment?.environment == [], "\(String(describing: noEnvironment?.environment))")
        let alone = parse(1, ["serve"] + environment + [102] + systems)
        check(alone?.arguments == ["serve"] && alone?.environment == environment, "one argument")
        let none = parse(0, environment + [102] + systems)
        check(none?.arguments == [] && none?.environment == environment, "no argument at all")

        // One of macOS's own programs: the bytes end with its arguments.
        let system = parse(2, ["/bin/sleep", "15"])
        check(system?.arguments == ["/bin/sleep", "15"] && system?.environment == [], "\(String(describing: system))")

        // Bytes that are cut short, or that say more than they hold.
        check(MacServers.parseProcessArguments([]) == nil, "nothing")
        check(MacServers.parseProcessArguments([2, 0, 0, 0]) == nil, "only the count")
        check(MacServers.parseProcessArguments(withUnsafeBytes(of: Int32(-1)) { Array($0) } + Array("/bin/x".utf8) + [0, 0]) == nil, "a count below zero")
        let short = parse(9, ["node", "server.js"])
        check(short?.arguments == ["node", "server.js"] && short?.environment == [], "a count past the end")
        let huge = parse(Int32.max, ["node", "server.js", "PATH=/usr/bin"])
        check(huge?.arguments == ["node", "server.js", "PATH=/usr/bin"] && huge?.environment == [], "the largest count")
        var open = bytes(count: 2, ["node", "server.js", "PATH=/usr/bin"])
        open.removeLast()
        check(MacServers.parseProcessArguments(open)?.environment == ["PATH=/usr/bin"], "no zero byte at the very end")
        let path = withUnsafeBytes(of: Int32(1)) { Array($0) } + Array("/usr/local/bin/node".utf8)
        check(MacServers.parseProcessArguments(path)?.arguments == [] && MacServers.parseProcessArguments(path)?.environment == [], "the path and nothing else")
    }

    // MARK: whose run started a server that named itself

    static func marksFromInFront(project: URL, neighbour: URL) {
        typealias Proc = MacServers.Proc
        let chat = "0e59402d-217f-49d0-aee2-35254ff858c2"
        let run = ["PATH=/usr/bin", "AGENT_OS_CODING_RUN=ada", "AGENT_OS_CODING_CHAT=\(chat)"]
        let ada = MacServers.RunMarks(agent: "ada", chat: chat)
        func proc(_ pid: pid_t, _ parent: pid_t, _ group: pid_t, started: Int64? = nil) -> Proc {
            Proc(pid: pid, parent: parent, group: group, startedAt: started ?? Int64(pid) * 1000)
        }
        /// `named`: the processes whose environment is not known. `known`: the others' (empty when not given).
        func marks(
            _ listener: pid_t, _ table: [Proc], named: Set<pid_t>, known: [pid_t: [String]],
            cwd: [pid_t: String] = [:], folders: [String: [String]]? = nil
        ) -> MacServers.RunMarks? {
            let picked = folders ?? ["ada": [project.path], "cody": [neighbour.path]]
            return MacServers.runMarks(
                of: listener, folders: { picked[$0] ?? [] },
                process: { pid in table.first { $0.pid == pid } },
                environment: { named.contains($0) ? nil : (known[$0] ?? []) },
                directory: { cwd[$0] ?? project.path })
        }

        // `pnpm dev` (300) > `next dev` (301) > the server that named itself (302), one process
        // group, detached from whatever started it (its parent is the system).
        let next = [proc(1, 0, 1), proc(300, 1, 300), proc(301, 300, 300), proc(302, 301, 300)]
        check(marks(302, next, named: [302], known: [301: run, 300: run]) == ada, "the server `next dev` runs is its run's")
        check(marks(302, next, named: [302], known: [301: ["AGENT_OS_CODING_RUN=ada"]]) == MacServers.RunMarks(agent: "ada", chat: nil), "without a chat")

        // A server whose own environment can be read decides for itself, mark or no mark.
        check(marks(302, next, named: [], known: [302: run]) == ada, "its own mark")
        check(marks(302, next, named: [], known: [302: ["PATH=/usr/bin"], 301: run, 300: run]) == nil, "its own environment without a mark: no mark")
        check(marks(302, next, named: [], known: [301: run]) == nil, "an environment the system does not give out is not asked about above")

        // Only the first process in front of it whose environment can be read: a mark further up does not count.
        check(marks(302, next, named: [302], known: [301: ["PATH=/usr/bin"], 300: run]) == nil, "what started it has no mark")
        check(marks(302, next, named: [302, 301], known: [300: run]) == ada, "past one that named itself too")

        // Never from another process group: a terminal's shell gives each command its own.
        let terminal = [proc(1, 0, 1), proc(400, 1, 400), proc(401, 400, 401), proc(402, 401, 401)]
        check(marks(402, terminal, named: [402, 401], known: [400: run]) == nil, "never a process of another group")
        check(marks(401, terminal, named: [401], known: [400: run]) == nil, "never the shell it was typed in")

        // Only from a process that runs from a folder picked for the agent its mark names.
        check(marks(302, next, named: [302], known: [301: run], cwd: [301: neighbour.path]) == nil, "what started it runs from somewhere else")
        check(marks(302, next, named: [302], known: [301: ["AGENT_OS_CODING_RUN=cody"]]) == nil, "its mark names an agent this folder is not picked for")
        check(marks(302, next, named: [302], known: [301: ["AGENT_OS_CODING_RUN=nobody"]]) == nil, "its mark names an agent with no folder")
        check(marks(302, next, named: [302], known: [301: run], folders: [:]) == nil, "no folder is picked at all")

        // Nothing in front of it, or nothing that can be what started it.
        check(marks(600, [proc(1, 0, 1), proc(600, 1, 600)], named: [600], known: [1: run]) == nil, "never the system")
        check(marks(302, [proc(302, 301, 300)], named: [302], known: [301: run]) == nil, "what started it is gone")
        check(marks(999, next, named: [999], known: [301: run]) == nil, "a process that is not there")
        let reused = [proc(1, 0, 1), proc(301, 1, 300, started: 9_000_000), proc(302, 301, 300, started: 1_000)]
        check(marks(302, reused, named: [302], known: [301: run]) == nil, "a number given out again since: started after the server")
        check(marks(302, [proc(302, 302, 300)], named: [302], known: [:]) == nil, "its own parent")

        // No further up than a few processes.
        let deep = [proc(1, 0, 1)] + (0...MacServers.marksFromAbove + 1).map { proc(pid_t(700 + $0), $0 == 0 ? 1 : pid_t(699 + $0), 700) }
        let bottom = pid_t(700 + MacServers.marksFromAbove + 1)
        check(marks(bottom, deep, named: Set(deep.map(\.pid)).subtracting([700]), known: [700: run]) == nil, "too far up")
        check(marks(bottom - 1, deep, named: Set(deep.map(\.pid)).subtracting([700]), known: [700: run]) == ada, "as far up as is looked")
    }

    // MARK: servers launchd runs

    static func launchdJobs() {
        typealias Proc = MacServers.Proc
        let listed = "PID\tStatus\tLabel\n-\t0\tcom.apple.SafariHistoryServiceAgent\n-\t-9\tcom.apple.progressd\n"
            + "21077\t0\tlocal.agentos.preview.agent-count-3418\n812\t0\tapplication.com.apple.Terminal.1152921500311.1152921500312\n"
            + "1\t0\tcom.example.one\n0\t0\tcom.example.zero\n-5\t0\tcom.example.minus\nnot a line\n77\t0\n88\t0\t\n\n"
        let jobs = MacServers.parseJobs(listed)
        check(jobs == [21077: "local.agentos.preview.agent-count-3418", 812: "application.com.apple.Terminal.1152921500311.1152921500312"], "\(jobs)")
        check(MacServers.parseJobs("").isEmpty, "no jobs")

        // `launchctl submit … next dev` (21077) with its server (21082) and a worker (21208).
        let targets = [21208, 21082, 21077].map { Proc(pid: $0, parent: 1, group: 21077, startedAt: 1) }
        check(MacServers.supervisor(of: targets, jobs: jobs) == "local.agentos.preview.agent-count-3418", "a server launchd runs as a job")
        check(MacServers.supervisor(of: Array(targets.prefix(2)), jobs: jobs) == nil, "a job's main process, not what it started")
        check(MacServers.supervisor(of: targets, jobs: [:]) == nil, "no job known")
        check(MacServers.supervisor(of: [], jobs: jobs) == nil, "nothing to stop")

        check(MacServers.StopOutcome.stopped.answer as NSDictionary == ["stopped": true], "stopped")
        check(MacServers.StopOutcome.nothing.answer as NSDictionary == ["stopped": false], "nothing of that agent's there")
        check(MacServers.StopOutcome.running.answer as NSDictionary == ["stopped": false, "reason": "running"], "still running")
        check(MacServers.StopOutcome.restarted.answer as NSDictionary == ["stopped": false, "reason": "restarted"], "started again")
        check(
            MacServers.StopOutcome.supervised(label: "local.job").answer as NSDictionary == ["stopped": false, "reason": "supervised", "label": "local.job"],
            "run by launchd")
    }

    // MARK: real servers on this Mac

    /// How long a copy of this program started below lives when nobody ends it. Each also
    /// ends when the tests that started it are gone, so a test that dies leaves nothing.
    static let fixtureLifetime = 90

    /// What a copy of this program started by the tests does, or false in the tests themselves.
    ///
    ///   --wait    nothing, for a while.
    ///   --serve   listens on a loopback port of its own (or `--port <n>`) and says
    ///             `port <n> pid <its pid>`. `--title <text>` then names itself the way Node
    ///             does (`process.title`, which Next.js sets to `next-server (v…)`); `--deaf`
    ///             ignores a request to stop.
    ///   --front   starts the same thing with `--serve` as a child in its own process group
    ///             and ends with it: `next dev` in front of the server it runs. With `--stay`
    ///             it lives on after the child, as a coding tool does after its server.
    ///   --keeper  starts it with `--serve` in a process group of the child's own, on one
    ///             port, and starts it again whenever it ends: something that keeps a server alive.
    ///
    /// All of them end when the process named by `--owner <pid>` is gone.
    static func fixture(_ arguments: [String]) -> Bool {
        if arguments.contains("--wait") {
            sleep(30)
            return true
        }
        func option(_ name: String) -> String? {
            guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return nil }
            return arguments[at + 1]
        }
        let owner = option("--owner").flatMap { pid_t($0) }
        /// Waits for `seconds`, or until the owner is gone, or until `until` says so.
        func live(_ seconds: Int = fixtureLifetime, until done: () -> Bool = { false }) {
            for _ in 0..<(seconds * 5) {
                if let owner, kill(owner, 0) != 0 { exit(0) }
                if done() { return }
                usleep(200_000)
            }
        }
        // What these write may be read by nobody any more.
        signal(SIGPIPE, SIG_IGN)
        let program = Bundle.main.executablePath ?? arguments[0]
        func child(_ mode: String, extra: [String] = [], ownGroup: Bool = false) -> pid_t {
            var passed: [String] = []
            var skip = false
            for argument in arguments.dropFirst() {
                if skip {
                    skip = false
                    continue
                }
                // Its owner is this process, not the tests.
                if argument == "--owner" {
                    skip = true
                    continue
                }
                if ["--front", "--keeper", "--stay"].contains(argument) { continue }
                passed.append(argument)
            }
            let argv: [UnsafeMutablePointer<CChar>?] =
                ([program, mode] + passed + extra + ["--owner", String(getpid())]).map { strdup($0) } + [nil]
            let envp: [UnsafeMutablePointer<CChar>?] = ProcessInfo.processInfo.environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
            var attributes: posix_spawnattr_t?
            posix_spawnattr_init(&attributes)
            if ownGroup {
                posix_spawnattr_setpgroup(&attributes, 0)
                posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETPGROUP))
            }
            var pid: pid_t = 0
            guard posix_spawn(&pid, program, nil, &attributes, argv, envp) == 0 else { exit(70) }
            return pid
        }
        func ended(_ pid: pid_t) -> Bool {
            var status: Int32 = 0
            return waitpid(pid, &status, WNOHANG) == pid
        }
        if arguments.contains("--front") {
            let server = child("--serve")
            live(until: { ended(server) })
            if arguments.contains("--stay") { live() }
            return true
        }
        if arguments.contains("--keeper") {
            // A free port, found by asking for one and giving it back.
            let asking = socket(AF_INET, SOCK_STREAM, 0)
            guard let port = listen(on: asking, port: 0) else { exit(72) }
            close(asking)
            var server = child("--serve", extra: ["--port", String(port)], ownGroup: true)
            live(until: {
                if ended(server) { server = child("--serve", extra: ["--port", String(port)], ownGroup: true) }
                return false
            })
            return true
        }
        guard arguments.contains("--serve") else { return false }
        let listening = socket(AF_INET, SOCK_STREAM, 0)
        guard let port = listen(on: listening, port: option("--port").flatMap { UInt16($0) } ?? 0) else { exit(71) }
        if let title = option("--title") { nameItself(title) }
        if arguments.contains("--deaf") { signal(SIGTERM, SIG_IGN) }
        print("port \(port) pid \(getpid())")
        fflush(stdout)
        live()
        return true
    }

    /// Listens on a loopback port (any free one for 0) and says which.
    static func listen(on descriptor: Int32, port: UInt16) -> UInt16? {
        guard descriptor >= 0 else { return nil }
        var yes: Int32 = 1
        setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafeMutablePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { plain in
                bind(descriptor, plain, length) == 0 && Darwin.listen(descriptor, 8) == 0 && getsockname(descriptor, plain, &length) == 0
            }
        }
        return bound ? UInt16(bigEndian: address.sin_port) : nil
    }

    /// Writes a name over this process's own arguments the way libuv does for Node's
    /// `process.title` (`uv_set_process_title`): the name at the first argument, cut to the
    /// room all the arguments took, and zero bytes over the rest of that room.
    static func nameItself(_ title: String) {
        let count = Int(CommandLine.argc)
        guard count > 0, let first = CommandLine.unsafeArgv[0], let last = CommandLine.unsafeArgv[count - 1] else { return }
        let room = (last + strlen(last) + 1) - first
        let text = Array(title.utf8.prefix(room - 1))
        text.withUnsafeBytes { _ = memcpy(first, $0.baseAddress, text.count) }
        memset(first + text.count, 0, room - text.count)
    }

    /// A listener started below: the process that holds the port, and the one the tests
    /// started (the same, unless it was started the way `next dev` starts its server).
    struct Server {
        var listener: MacServers.Proc
        var front: MacServers.Proc
        var port: Int
        var pids: Set<pid_t> { [listener.pid, front.pid] }
    }

    /// Starts `command` (a copy of this program when it begins with `--`) in `directory`,
    /// with only `marks` beside a PATH in its environment, as a process group of its own (a
    /// command that a coding tool, or a person in a terminal, started), and reads the
    /// `port <n> pid <pid>` it says.
    static func serve(_ command: [String] = ["--serve"], marks: [String: String] = [:], in directory: URL) -> Server {
        var ends: [Int32] = [0, 0]
        precondition(pipe(&ends) == 0)
        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_adddup2(&actions, ends[1], 1)
        posix_spawn_file_actions_addclose(&actions, ends[0])
        posix_spawn_file_actions_addclose(&actions, ends[1])
        posix_spawn_file_actions_addchdir(&actions, directory.path)
        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        posix_spawnattr_setpgroup(&attributes, 0)
        posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETPGROUP))
        let own = command.first?.hasPrefix("--") == true
        let program = own ? (Bundle.main.executablePath ?? CommandLine.arguments[0]) : command[0]
        let arguments = own ? [program] + command + ["--owner", String(getpid())] : command
        let argv: [UnsafeMutablePointer<CChar>?] = arguments.map { strdup($0) } + [nil]
        let envp: [UnsafeMutablePointer<CChar>?] =
            (["PATH": "/usr/bin:/bin"].merging(marks) { $1 }).map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer {
            for pointer in argv { free(pointer) }
            for pointer in envp { free(pointer) }
        }
        var pid: pid_t = 0
        precondition(posix_spawn(&pid, program, &actions, &attributes, argv, envp) == 0, "could not start \(program)")
        close(ends[1])
        defer { close(ends[0]) }
        var waiting = pollfd(fd: ends[0], events: Int16(POLLIN), revents: 0)
        precondition(poll(&waiting, 1, 15_000) == 1, "the listener did not say its port")
        var buffer = [UInt8](repeating: 0, count: 64)
        let count = read(ends[0], &buffer, buffer.count)
        let words = String(decoding: buffer.prefix(max(count, 0)), as: UTF8.self).split(whereSeparator: { $0 == " " || $0 == "\n" })
        guard words.count == 4, words[0] == "port", let port = Int(words[1]), words[2] == "pid", let holder = pid_t(words[3]),
            let front = MacServers.process(pid), let listener = MacServers.process(holder)
        else { preconditionFailure("the listener said \(words)") }
        // The name is written just before the line; a moment more before anyone looks.
        Thread.sleep(forTimeInterval: 0.2)
        return Server(listener: listener, front: front, port: port)
    }

    /// Whether this very process is still there (not whatever got its number since).
    static func running(_ process: MacServers.Proc) -> Bool {
        var status: Int32 = 0
        // One of this program's own children that ended is kept by the system until asked about.
        _ = waitpid(process.pid, &status, WNOHANG)
        return MacServers.isRunning(process)
    }

    static func gone(_ process: MacServers.Proc, within seconds: TimeInterval = 3) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while running(process), Date() < deadline { Thread.sleep(forTimeInterval: 0.05) }
        return !running(process)
    }

    /// Ends what these tests started and nothing else: each by its number and its start
    /// time, what is in front first (so nothing starts a listener again).
    static func end(_ servers: [Server]) {
        for process in servers.map(\.front) + servers.map(\.listener) where running(process) {
            kill(process.pid, SIGKILL)
            _ = gone(process)
        }
    }

    /// `node`, when this Mac has one: the real `process.title`.
    static func node() -> String? {
        (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map { "\($0)/node" }
            .first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    /// Which servers the app lists, puts on a chat, stops at quit and stops on Stop, with
    /// real listeners on this Mac: a coding run's, a person's own, and ones started the way
    /// `next dev` starts its server.
    static func realServers(base: URL, project: URL, neighbour: URL) throws {
        let ada = "fixture-ada-\(getpid())"
        let cody = "fixture-cody-\(getpid())"
        let chat = "0e59402d-217f-49d0-aee2-35254ff858c2"
        let other = base.appendingPathComponent("other")
        let home = Home(root: base.appendingPathComponent("home"))
        for folder in [other, home.root] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        // Only these tests' own folders, for agents nobody else has: nothing else on this
        // Mac can be listed, asked to stop or stopped through this list.
        let picked = ["agents": [ada: [CodingPolicy.canonical(project.path)], cody: [CodingPolicy.canonical(other.path)]]]
        try JSONSerialization.data(withJSONObject: picked).write(to: home.codingFolders)
        let servers = MacServers(address: "127.0.0.1", port: 9, secret: "", home: home)
        servers.stopGrace = 0.6
        servers.stopSettle = 0.6
        servers.jobs = { [:] }
        let run = [MacServers.codingRunMark: ada, MacServers.codingChatMark: chat]
        let name = "next-server (v16.1.6)"

        var all: [Server] = []
        defer { end(all) }
        func start(_ command: [String] = ["--serve"], marks: [String: String] = [:], in directory: URL) -> Server {
            let server = serve(command, marks: marks, in: directory)
            all.append(server)
            return server
        }
        let started = start(marks: run, in: project)  // a coding run's server
        let manual = start(in: project)  // the person's own, typed in a terminal in the same folder
        let elsewhere = start(marks: run, in: neighbour)  // the run's mark, not from the agent's folder
        let anothers = start(marks: [MacServers.codingRunMark: cody], in: project)  // another agent's run, in this folder
        let next = start(["--front", "--title", name], marks: run, in: project)  // `next dev` and its server
        let manualNext = start(["--front", "--title", name], in: project)  // the same, typed by the person
        let alone = start(["--serve", "--title", name], marks: run, in: project)  // named itself, nothing in front
        let kept = start(marks: run, in: project)  // for launchd's part below

        // The server `next dev` runs is a child in the same process group that named itself,
        // and its bytes no longer say where its environment starts.
        check(next.listener.pid != next.front.pid && next.listener.parent == next.front.pid, "the server is a child of what started it")
        check(next.listener.group == next.front.group, "in the same process group")
        let read = MacServers.processArguments(next.listener.pid)
        check(read?.arguments.first == name, "and named itself: \(String(describing: read?.arguments))")
        check(read != nil && read?.environment == nil, "its environment is not known")
        check(MacServers.knownEnvironment(next.front.pid).map { MacServers.runMarks(in: $0) } == MacServers.RunMarks(agent: ada, chat: chat), "what is in front of it has the marks")
        check(MacServers.knownEnvironment(started.listener.pid)?.contains("\(MacServers.codingRunMark)=\(ada)") == true, "an ordinary server's own are read")

        // The same with a real Node, when this Mac has one: `process.title` itself.
        var nodes: Server?
        if let node = node() {
            let serving = "process.title=\(String(reflecting: name));const s=require('net').createServer();"
                + "s.listen(0,'127.0.0.1',()=>console.log('port '+s.address().port+' pid '+process.pid));"
                + "setInterval(()=>{try{process.kill(\(getpid()),0)}catch{process.exit(0)}},200);setTimeout(()=>process.exit(0),\(fixtureLifetime * 1000));"
            let front = "const c=require('child_process').spawn(process.execPath,['-e',\(String(reflecting: serving))],{stdio:'inherit'});c.on('exit',()=>process.exit(0));"
            let server = start([node, "-e", front], marks: run, in: project)
            nodes = server
            let bytes = MacServers.processArguments(server.listener.pid)
            check(bytes?.arguments.first == name, "Node's own `process.title`: \(String(describing: bytes?.arguments))")
            check(bytes != nil && bytes?.environment == nil, "Node's `process.title` leaves the environment not known")
            check(server.listener.parent == server.front.pid && server.listener.group == server.front.group, "a child in its parent's group")
        } else {
            print("mac servers: no node on this Mac's PATH, so `process.title` itself was not tried")
        }
        let ours = Set(all.flatMap(\.pids))

        // The list: what runs from the agent's folder, with the chat only on what its run started.
        let rows = servers.listed()
        func row(_ server: Server, _ agent: String) -> PreviewPorts.Listed? {
            rows.first { $0.port == server.port && $0.agentSlug == agent }
        }
        check(row(started, ada)?.threadId == chat, "a coding run's server is on its chat")
        check(row(manual, ada) != nil && row(manual, ada)?.threadId == nil, "a person's own server is listed, on no chat")
        check(row(elsewhere, ada) == nil, "a server outside the agent's folders is not listed")
        check(row(anothers, ada) != nil && row(anothers, ada)?.threadId == nil, "another agent's run puts no chat on this agent's row")
        check(row(anothers, cody) == nil, "and is not that agent's server: not its folder")
        check(row(next, ada)?.threadId == chat, "a server started the way `next dev` starts one is on its chat")
        check(row(manualNext, ada) != nil && row(manualNext, ada)?.threadId == nil, "the same typed by the person is on no chat")
        check(row(alone, ada) != nil && row(alone, ada)?.threadId == nil, "one that named itself with nothing in front is listed, on no chat")
        if let nodes { check(row(nodes, ada)?.threadId == chat, "Node's own `process.title`: on its chat") }

        // Stop says "stopped" only for a server that is gone.
        let free = started.port == 1 ? 2 : 1
        check(servers.stop(port: free, agent: ada, protecting: []) == .nothing, "nothing listens there")
        check(servers.stop(port: manual.port, agent: cody, protecting: []) == .nothing && running(manual.listener), "not another agent's to stop")
        check(servers.stop(port: elsewhere.port, agent: ada, protecting: []) == .nothing && running(elsewhere.listener), "not from the agent's folders")
        let plain = start(marks: run, in: project)
        check(servers.stop(port: plain.port, agent: ada, protecting: []) == .stopped && !running(plain.listener), "stopped: gone when it says so")
        let deaf = start(["--serve", "--deaf"], marks: run, in: project)
        check(servers.stop(port: deaf.port, agent: ada, protecting: []) == .stopped && !running(deaf.listener), "one that does not listen to a request is ended, then stopped")

        // A coding tool with its server in the same process group: the server goes, the tool stays.
        let tool = start(["--front", "--stay"], marks: run, in: project)
        check(servers.stop(port: tool.port, agent: ada, protecting: [tool.front.pid]) == .stopped, "a run's server is stopped")
        check(!running(tool.listener) && running(tool.front), "and the run that started it goes on")

        // Something keeps starting it again on the same port: not "stopped".
        let keeper = start(["--keeper"], marks: run, in: project)
        check(keeper.listener.group != keeper.front.group, "what keeps it is another process group")
        check(servers.stop(port: keeper.port, agent: ada, protecting: []) == .restarted, "started again is not stopped")
        check(!running(keeper.listener) && running(keeper.front), "the one that was there is gone, what keeps it is not")
        // Ended here, by its number: what keeps it first, and the listener it started goes with its owner.
        kill(keeper.front.pid, SIGKILL)
        check(gone(keeper.front), "what kept it is ended")
        Thread.sleep(forTimeInterval: 0.6)
        check(servers.stop(port: keeper.port, agent: ada, protecting: []) == .nothing, "and nothing listens there any more")

        // A server launchd runs as a job is not signalled: launchd would start it again.
        servers.jobs = { [kept.listener.pid: "local.fixture.kept"] }
        check(servers.stop(port: kept.port, agent: ada, protecting: []) == .supervised(label: "local.fixture.kept"), "launchd's job is named")
        check(running(kept.listener), "and nothing was sent to it")
        servers.jobs = { [:] }
        // None of these is one of launchd's jobs, as launchd itself lists them now.
        let real = MacServers.launchdJobs()
        check(!real.isEmpty, "launchd's own list was read")
        check(Set(real.keys).isDisjoint(with: ours), "nothing started here is a job of launchd's")

        // Quitting the app: only what a coding run started, from that agent's folder.
        let chosen = Set(MacServers.serversOfCodingRuns(home: home, protecting: [], jobs: [:]).map(\.pid))
        check(chosen.isSubset(of: ours), "nothing that is not these tests' own: \(chosen.subtracting(ours))")
        let job = [kept.listener.pid: "local.fixture.kept"]
        let withJob = Set(MacServers.serversOfCodingRuns(home: home, protecting: [], jobs: job).map(\.pid))
        check(chosen.contains(kept.listener.pid) && withJob == chosen.subtracting(kept.pids), "a job of launchd's is left out, and said")
        let asked = Set(MacServers.askServersOfCodingRunsToStop(home: home, protecting: [], jobs: job).map(\.pid))
        check(asked == withJob, "what is asked is what was chosen")
        check(asked.contains(started.listener.pid), "a coding run's server is asked to stop")
        check(asked.isSuperset(of: next.pids), "and so is one started the way `next dev` starts one, with what is in front of it")
        if let nodes { check(asked.isSuperset(of: nodes.pids), "Node's own `process.title`: asked too") }
        check(asked.isDisjoint(with: manual.pids), "a person's own server is left alone")
        check(asked.isDisjoint(with: manualNext.pids), "and the person's own `next dev`")
        check(asked.isDisjoint(with: elsewhere.pids), "one outside the agent's folders is left alone")
        check(asked.isDisjoint(with: anothers.pids), "one whose run was for an agent this folder is not picked for is left alone")
        check(asked.isDisjoint(with: alone.pids), "one that named itself with nothing in front is left alone")
        check(asked.isDisjoint(with: tool.pids), "a run that goes on is not a server")
        check(gone(started.listener) && gone(next.listener) && gone(next.front), "what was asked stopped")
        if let nodes { check(gone(nodes.listener) && gone(nodes.front), "Node's too") }
        for server in [manual, manualNext, elsewhere, anothers, alone, kept] {
            check(running(server.listener), "the others still run: port \(server.port)")
        }
    }
}
