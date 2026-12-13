import Foundation

/// Coding runs on this Mac: Claude Code or Codex started in a folder the
/// person chose, for a coding agent in the VM (Claude Code Cody, Codex Ada).
///
/// The agent computer is Linux. A project on the Mac has the Mac's builds of
/// its tools and the person's uncommitted work, so the coding tool has to run
/// here, on the files as they are, the way a coding app on the Mac runs it.
/// The web app asks through the bridge; the agent's own `claude` or `codex`
/// command inside the VM is only the far end of that (see
/// apps/mastra-runtime/shims/mac-folder-relay.mjs).
///
/// Three things decide what may run, and all three are on this side:
///
///   - The folder. Only one the person picked in the Finder for that agent
///     (the Mac app writes `coding-folders.json` in its own folder, which the
///     VM cannot reach). The run starts in that folder, or in the one git
///     worktree of it the chat's pass names (CodingWorktrees.swift).
///   - The tool. Claude Code or Codex as installed on this Mac, signed in as
///     the person signed them in. Nothing is copied into the VM.
///   - The command line. Rewritten by `CodingPolicy`: Claude Code on auto,
///     Codex in its sandbox with its automatic review.
///
/// A run's output is kept in files and read from an offset, so a run of hours
/// is followed with short requests, and a reader that falls behind loses
/// nothing.
final class CodingRuns: @unchecked Sendable {
    static let shared = CodingRuns()

    /// Changed only under `lock`.
    private final class Run: @unchecked Sendable {
        let id: String
        let pid: pid_t
        let directory: URL
        /// The agent the run is for, and its chat when it said one: a server
        /// that agent's runs started is in use while one of its runs goes on
        /// (MacServers, `lookForUnused`).
        let agent: String
        let chat: String?
        var exitCode: Int32?
        var endedAt: Date?
        /// When somebody last asked what it wrote, by the clock that stands
        /// still while the Mac sleeps.
        var lastRead = ProcessInfo.processInfo.systemUptime
        init(id: String, pid: pid_t, directory: URL, agent: String, chat: String?) {
            self.id = id
            self.pid = pid
            self.directory = directory
            self.agent = agent
            self.chat = chat
        }
        var out: URL { directory.appendingPathComponent("out") }
        var err: URL { directory.appendingPathComponent("err") }
    }

    struct Refused: Error {
        let code: String
        let message: String
    }

    private let lock = NSLock()
    private var runs: [String: Run] = [:]
    private var environment: [String: String]?
    private var watch: DispatchSourceTimer?

    /// Several chats can each have a run. More than this is a loop, not work.
    private static let maxRunning = 8
    /// A finished run's output is kept this long for a reader that is behind.
    private static let keepFinished: TimeInterval = 30 * 60
    private static let maxChunk = 512 * 1024
    /// The command that started a run asks what it wrote all the time, for as
    /// long as it lives. Nobody asking for this long means that command is
    /// gone (the chat's run was stopped, the agent computer restarted), and
    /// the run would go on changing files with nobody to see it.
    private static let abandonedAfter: TimeInterval = 120

    // MARK: Start

    func start(
        home: Home, tool: String, arguments: [String], folder: String, agent: String, chat: String? = nil, input: Data,
        claudeApiKey: String? = nil, worktree: String? = nil
    ) throws -> String {
        guard CodingPolicy.tools.contains(tool) else {
            throw Refused(code: "refused", message: "Only claude and codex run on the Mac, not \(tool).")
        }
        let approved = CodingPolicy.readApproved(home.codingFolders)
        guard let directory = CodingPolicy.approved(folder, agent: agent, in: approved) else {
            throw Refused(
                code: "not_approved",
                message: "This folder is not on this agent's list on this Mac any more. Ask the person to pick it again with the folder button beside the message box, then call mac_folder_open again.")
        }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: directory, isDirectory: &isDirectory), isDirectory.boolValue else {
            throw Refused(code: "folder_missing", message: "The folder is no longer there: \(directory)")
        }
        // A worktree named in the pass: the run starts there, or not at all.
        // Never in the folder instead, where it would change other work.
        var start = directory
        if let worktree {
            let resolution = CodingWorktrees.resolve(worktree, of: directory)
            guard case .found(let path) = resolution else {
                let refusal = CodingWorktrees.refusal(resolution, name: worktree)
                throw Refused(code: refusal?.code ?? "worktree_not_found", message: refusal?.message ?? "")
            }
            start = path
        }
        let rewritten: [String]
        do {
            rewritten = try CodingPolicy.arguments(tool: tool, arguments)
        } catch let refusal as CodingPolicy.Refused {
            throw Refused(code: "refused", message: refusal.reason)
        }
        var environment = shellEnvironment()
        // Everything the run starts carries this too, a dev server included:
        // how the app tells, when it quits, the servers an agent's run started
        // from one the person started themselves (MacServers.swift).
        environment[MacServers.codingRunMark] = agent
        // And the chat it is for, so the web app's chat list shows a server
        // left running on the chat that started it. Nothing is decided by it.
        if let chat, MacServers.isChatId(chat) { environment[MacServers.codingChatMark] = chat }
        // API key on for this message: Claude Code runs on the agent
        // computer's Anthropic key, through its relay, not on the Mac's own
        // sign-in. The Mac reaches the agent computer at this port.
        if let claudeApiKey {
            guard tool == "claude" else {
                throw Refused(code: "refused", message: "Only Claude Code runs on the agent computer's API key.")
            }
            do {
                environment = try CodingPolicy.withClaudeApiKey(
                    environment, key: claudeApiKey, relay: "http://127.0.0.1:\(Ports.agentComputerOnMac)/claude-api")
            } catch let refusal as CodingPolicy.Refused {
                throw Refused(code: "refused", message: refusal.reason)
            }
        }
        guard let binary = Bridge.find(tool, path: environment["PATH"]) else {
            let name = tool == "claude" ? "Claude Code" : "Codex"
            throw Refused(
                code: "not_installed",
                message: "\(name) is not installed on this Mac. A run in a folder on the Mac uses the Mac's own \(name), not the one in this agent computer. Tell the person to install \(name) on the Mac and sign in to it there (run `\(tool)` once in Terminal), then try again.")
        }

        prune()
        lock.lock()
        let running = runs.values.filter { $0.exitCode == nil }.count
        lock.unlock()
        guard running < Self.maxRunning else {
            throw Refused(code: "busy", message: "\(running) coding runs are already going on this Mac. Wait for one to finish, or stop one.")
        }

        let id = UUID().uuidString.lowercased()
        let files = FileManager.default.temporaryDirectory
            .appendingPathComponent("agent-os-coding-\(getpid())", isDirectory: true)
            .appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: files, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let stdin = files.appendingPathComponent("in")
        try input.write(to: stdin, options: .atomic)
        let pid = try Self.spawn(
            binary: binary, arguments: rewritten, directory: start, environment: environment,
            input: stdin.path, output: files.appendingPathComponent("out").path, errors: files.appendingPathComponent("err").path)
        let run = Run(id: id, pid: pid, directory: files, agent: agent, chat: chat.flatMap { MacServers.isChatId($0) ? $0.lowercased() : nil })
        lock.lock()
        runs[id] = run
        lock.unlock()
        // Only a run that started is written down: the chat list shows the
        // worktrees a chat's runs worked in (CodingWorktrees.listed).
        if worktree != nil, start != directory, let chat {
            CodingWorktrees.record(
                .init(
                    agent: agent, chat: chat, folder: directory, worktree: start, at: Date().timeIntervalSince1970,
                    made: CodingWorktrees.made(start, of: directory)),
                in: home.codingWorktrees)
        }
        // A worktree the run makes for itself and then works in is noticed
        // while it runs, for the same list (CodingWorktreeWatch.swift). Only
        // looked at: where this run and the next ones start does not change.
        CodingWorktreeWatch.shared.started(
            id: id, pid: pid, agent: agent, chat: chat, folder: directory, file: home.codingWorktrees)
        watchForAbandoned()
        Thread.detachNewThread { [weak self] in
            var status: Int32 = 0
            while waitpid(pid, &status, 0) < 0 {
                if errno != EINTR { break }
            }
            // Ended by itself: its exit code. Ended by a signal: 128 plus the signal, as a shell says it.
            let signal = status & 0x7f
            let code = signal == 0 ? (status >> 8) & 0xff : 128 + signal
            self?.lock.lock()
            run.exitCode = code
            run.endedAt = Date()
            self?.lock.unlock()
            CodingWorktreeWatch.shared.ended(id: id)
        }
        return id
    }

    /// Starts the tool in its own process group, so stopping the run stops
    /// what the tool started too, with nothing of this process's left open
    /// in it but the three files.
    private static func spawn(
        binary: String, arguments: [String], directory: String, environment: [String: String],
        input: String, output: String, errors: String
    ) throws -> pid_t {
        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_addopen(&actions, 0, input, O_RDONLY, 0)
        posix_spawn_file_actions_addopen(&actions, 1, output, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        posix_spawn_file_actions_addopen(&actions, 2, errors, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        posix_spawn_file_actions_addchdir(&actions, directory)

        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        // This process ignores INT, TERM and PIPE while the VM runs, and a
        // child keeps what it is given: without this a run could not be stopped.
        var defaults = sigset_t()
        sigfillset(&defaults)
        posix_spawnattr_setsigdefault(&attributes, &defaults)
        var none = sigset_t()
        sigemptyset(&none)
        posix_spawnattr_setsigmask(&attributes, &none)
        posix_spawnattr_setpgroup(&attributes, 0)
        posix_spawnattr_setflags(
            &attributes,
            Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_CLOEXEC_DEFAULT))

        let argv: [UnsafeMutablePointer<CChar>?] = ([binary] + arguments).map { strdup($0) } + [nil]
        let envp: [UnsafeMutablePointer<CChar>?] = environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer {
            for pointer in argv { free(pointer) }
            for pointer in envp { free(pointer) }
        }
        var pid: pid_t = 0
        let result = posix_spawn(&pid, binary, &actions, &attributes, argv, envp)
        guard result == 0 else {
            throw Refused(code: "failed", message: "The run could not be started: \(String(cString: strerror(result)))")
        }
        return pid
    }

    // MARK: Read and stop

    /// What the run has written from these offsets on, waiting up to `waitMs`
    /// for something new. `done` only once everything has been read.
    func read(id: String, offset: Int, errorOffset: Int, waitMs: Int) -> [String: Any]? {
        lock.lock()
        let found = runs[id]
        lock.unlock()
        guard let run = found else { return nil }
        let deadline = Date().addingTimeInterval(Double(min(max(waitMs, 0), 15_000)) / 1000)
        while true {
            lock.lock()
            let exitCode = run.exitCode
            run.lastRead = ProcessInfo.processInfo.systemUptime
            lock.unlock()
            let out = Self.slice(run.out, from: offset)
            let err = Self.slice(run.err, from: errorOffset)
            if !out.isEmpty || !err.isEmpty || exitCode != nil || Date() >= deadline {
                // Whether it is all read is asked after the read, so nothing
                // written in between is lost.
                let finished = exitCode != nil
                    && Self.size(run.out) <= offset + out.count && Self.size(run.err) <= errorOffset + err.count
                var answer: [String: Any] = [
                    "ok": true,
                    "out": out.base64EncodedString(),
                    "err": err.base64EncodedString(),
                    "offset": offset + out.count,
                    "errOffset": errorOffset + err.count,
                    "done": finished,
                ]
                if finished, let exitCode { answer["exitCode"] = Int(exitCode) }
                return answer
            }
            Thread.sleep(forTimeInterval: 0.1)
        }
    }

    func stop(id: String) -> Bool {
        lock.lock()
        let found = runs[id]
        lock.unlock()
        guard let run = found else { return false }
        Self.end(run.pid)
        return true
    }

    /// Stops the runs nobody reads any more. One timer, started with the first run.
    private func watchForAbandoned() {
        lock.lock()
        defer { lock.unlock() }
        guard watch == nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        timer.schedule(deadline: .now() + 15, repeating: 15)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            let now = ProcessInfo.processInfo.systemUptime
            self.lock.lock()
            let abandoned = self.runs.values.filter { $0.exitCode == nil && now - $0.lastRead > Self.abandonedAfter }
            self.lock.unlock()
            for run in abandoned {
                FileHandle.standardError.write(Data("agent-os-vm: nobody is reading coding run \(run.id) any more; stopping it\n".utf8))
                Self.end(run.pid)
            }
        }
        timer.resume()
        watch = timer
    }

    /// The runs going on now, by the process each started with.
    func runningPids() -> Set<pid_t> {
        lock.lock()
        defer { lock.unlock() }
        return Set(runs.values.filter { $0.exitCode == nil }.map(\.pid))
    }

    /// The runs going on now, by whose they are: each one's agent, and its chat when it said one.
    func runningFor() -> [(agent: String, chat: String?)] {
        lock.lock()
        defer { lock.unlock() }
        return runs.values.filter { $0.exitCode == nil }.map { ($0.agent, $0.chat) }
    }

    /// The app is closing: nothing it started goes on without it.
    func stopAll() {
        lock.lock()
        let running = runs.values.filter { $0.exitCode == nil }
        lock.unlock()
        for run in running { kill(-run.pid, SIGTERM) }
        guard !running.isEmpty else { return }
        Thread.sleep(forTimeInterval: 1)
        for run in running { kill(-run.pid, SIGKILL) }
    }

    /// Asks the whole group to stop, and stops it if it has not five seconds on.
    private static func end(_ pid: pid_t) {
        guard kill(-pid, SIGTERM) == 0 else { return }
        DispatchQueue.global().asyncAfter(deadline: .now() + 5) { kill(-pid, SIGKILL) }
    }

    private func prune() {
        lock.lock()
        let old = runs.values.filter { ($0.endedAt.map { Date().timeIntervalSince($0) } ?? 0) > Self.keepFinished }
        for run in old { runs[run.id] = nil }
        lock.unlock()
        for run in old { try? FileManager.default.removeItem(at: run.directory) }
    }

    private static func size(_ file: URL) -> Int {
        ((try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? NSNumber)?.intValue ?? 0
    }

    private static func slice(_ file: URL, from offset: Int) -> Data {
        guard offset >= 0, let handle = try? FileHandle(forReadingFrom: file) else { return Data() }
        defer { try? handle.close() }
        guard (try? handle.seek(toOffset: UInt64(offset))) != nil else { return Data() }
        return (try? handle.read(upToCount: maxChunk)) ?? Data()
    }

    // MARK: The person's shell

    /// What a command typed in the person's terminal would start with.
    ///
    /// An app opened from the Finder has a bare PATH, and a coding tool started
    /// with it finds no `npm`, or finds another Node than the person's (seen on
    /// 2026-12-03: Claude Code picked a Node from `~/.nvm` on a Mac whose shell
    /// uses another). So the person's own shell is asked once, as a login shell
    /// that reads their settings, and its answer is kept while the app runs.
    /// The bridge asks the Mac's `gh` with it too (`/host/github/pulls`).
    func shellEnvironment() -> [String: String] {
        lock.lock()
        defer { lock.unlock() }
        if let environment { return environment }
        let resolved = Self.askShell() ?? Self.bareEnvironment()
        environment = resolved
        return resolved
    }

    private static func bareEnvironment() -> [String: String] {
        let ours = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        var environment: [String: String] = [
            "HOME": home,
            "USER": NSUserName(),
            "LOGNAME": NSUserName(),
            "SHELL": loginShell(),
            "TMPDIR": NSTemporaryDirectory(),
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
        ]
        for name in ["LANG", "LC_ALL", "SSH_AUTH_SOCK"] {
            if let value = ours[name], !value.isEmpty { environment[name] = value }
        }
        return withToolFolders(environment)
    }

    /// Where coding tools are installed, after whatever the shell said.
    private static func withToolFolders(_ environment: [String: String]) -> [String: String] {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        var folders = (environment["PATH"] ?? "").split(separator: ":").map(String.init)
        for folder in ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        where !folders.contains(folder) {
            folders.append(folder)
        }
        var result = environment
        result["PATH"] = folders.joined(separator: ":")
        return result
    }

    private static func loginShell() -> String {
        if let entry = getpwuid(getuid()), let shell = entry.pointee.pw_shell {
            let path = String(cString: shell)
            if FileManager.default.isExecutableFile(atPath: path) { return path }
        }
        return "/bin/zsh"
    }

    private static let mark = "__AGENT_OS_ENVIRONMENT__"

    private static func askShell() -> [String: String]? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: loginShell())
        process.arguments = ["-ilc", "printf '%s\\0' \(mark); /usr/bin/env -0"]
        // Only what a login starts with: what this app was started with (a
        // terminal's variables, in a development run) is not the person's shell.
        var start = bareEnvironment()
        start["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        start["TERM"] = "dumb"
        process.environment = start
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return nil }
        let deadline = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 10, execute: deadline)
        let data = (try? output.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        deadline.cancel()
        guard process.terminationStatus == 0, let from = data.range(of: Data("\(mark)\0".utf8)) else { return nil }
        var environment: [String: String] = [:]
        for entry in data[from.upperBound...].split(separator: 0) {
            let text = String(decoding: entry, as: UTF8.self)
            guard let equals = text.firstIndex(of: "=") else { continue }
            environment[String(text[..<equals])] = String(text[text.index(after: equals)...])
        }
        guard environment["PATH"]?.isEmpty == false else { return nil }
        // The shell's own bookkeeping, and the marks of a coding tool this
        // app may itself have been started from.
        for name in ["_", "SHLVL", "PWD", "OLDPWD", "TERM", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] {
            environment[name] = nil
        }
        return withToolFolders(environment)
    }
}

extension Home {
    /// The folders the person chose for coding agents, written by the Mac app
    /// (AppWindow.swift, "Folders for coding agents") and only read here.
    var codingFolders: URL { root.appendingPathComponent("coding-folders.json") }

    /// The worktrees chats' runs started in, written and read only here
    /// (CodingWorktrees.swift). Holds paths: never sent anywhere.
    var codingWorktrees: URL { root.appendingPathComponent("coding-worktrees.json") }
}
