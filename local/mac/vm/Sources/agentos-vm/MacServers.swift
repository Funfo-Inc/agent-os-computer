import Darwin
import Foundation
import Network

/// Servers on this Mac, for an agent's browser in the VM.
///
/// A coding agent's dev server runs on this Mac, in the folder the person
/// picked for that agent (CodingRuns.swift). The agent's browser runs in the
/// VM, where `localhost` is the VM, so it could not open the page the person
/// sees at the same address in their own browser. The agent computer sends
/// its browsers' connections to `localhost` through a proxy of its own
/// (apps/mastra-runtime/src/browser-loopback.ts), and when the agent has
/// nothing on that port itself it asks this side for one.
///
/// Every connection starts here and goes toward the VM, like the ports
/// carried the other way (Preview.swift): nothing in the VM can open one to
/// this Mac. This waits on the agent computer for what it wants
/// (`/preview/mac/dials`) and, for each port, connects only when a server
/// listening there runs from a folder the person picked for that agent (its
/// working directory is the folder or inside it). It then carries the
/// connection in with `CONNECT mac-dial:<id>` and the secret. Anything else is
/// refused, and the agent's browser gets the agent computer's own port, as
/// before. So a port gives nothing away unless it is the agent's own project:
/// not the app's own addresses, not a database another program runs, not a
/// server from a folder the person chose for another agent.
///
/// The same rule decides what the web app lists as an agent's servers on this
/// Mac, and what its Stop button may end: only a server on that port whose
/// working directory is in a folder picked for that agent. The list says the
/// memory each holds (`footprint`). A server a coding run started (it carries
/// `codingRunMark`) also ends by itself: once nothing has used it for an hour
/// (`lookForUnused`: a page open on it holds a connection, so a preview
/// somebody is looking at stays), and when the app quits. One the person
/// started in their own terminal is left alone either way.
///
/// Stop answers only once it has looked: "stopped" means nothing from the
/// agent's folders listens on the port any more. A server launchd runs as a
/// job (`launchctl submit`) is not signalled at all, here or at quit: launchd
/// would start it again at once. Stop then says which job it is.
final class MacServers: @unchecked Sendable {
    struct Dial: Decodable, Sendable {
        var id: String
        var port: Int
        var agent: String
    }

    private struct Answer: Decodable {
        var dials: [Dial]
    }

    /// One listening socket on this Mac and the process holding it.
    struct Listener: Sendable, Equatable {
        var pid: pid_t
        var port: Int
        /// `127.0.0.1`, `[::1]` or `*`, as `lsof` writes it.
        var address: String
    }

    /// The VM's address, and the agent computer's port there.
    private let address: String
    private let port: Int
    private let secret: String
    private let home: Home
    private let lock = NSLock()
    private var looked: [Int: (at: Date, listeners: [Listener])] = [:]
    /// How long a server asked to stop is given before it is ended, and how
    /// long Stop then waits to see whether something starts it again.
    var stopGrace: TimeInterval = 5
    var stopSettle: TimeInterval = 1
    /// The jobs launchd runs now, by the process each runs as.
    var jobs: @Sendable () -> [pid_t: String] = { MacServers.launchdJobs() }
    /// A server a coding run started stops once nothing has used it this long.
    var idleLimit: TimeInterval = 60 * 60
    /// How often servers are looked at for that.
    var idleEvery: TimeInterval = 60
    /// What the last look saw of each server a coding run started, by its
    /// process (`pid:startedAt`): when it was last used (or first seen), and
    /// whether it was in use then. Changed only under `lock`.
    private var idle: [String: (lastUsed: Date, used: Bool)] = [:]
    /// Servers launchd keeps running: never stopped for being unused, and said once. Under `lock`.
    private var leftToLaunchd: Set<String> = []

    init(address: String, port: Int, secret: String, home: Home) {
        self.address = address
        self.port = port
        self.secret = secret
        self.home = home
    }

    func run() async {
        while !Task.isCancelled {
            guard let url = URL(string: "http://\(address):\(port)/preview/mac/dials?wait=25000") else { return }
            var request = URLRequest(url: url, timeoutInterval: 35)
            request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
            guard let (data, response) = try? await URLSession.shared.data(for: request),
                let status = (response as? HTTPURLResponse)?.statusCode
            else {
                // Not answering (it is starting or restarting).
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                continue
            }
            if status == 404 {
                // An agent computer from before this: nothing will be asked.
                try? await Task.sleep(nanoseconds: 60_000_000_000)
                continue
            }
            guard status == 200, let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                continue
            }
            for dial in answer.dials {
                DispatchQueue.global(qos: .userInitiated).async { [self] in serve(dial) }
            }
        }
    }

    // MARK: one connection

    private func serve(_ dial: Dial) {
        guard (1...65_535).contains(dial.port), let host = host(for: dial) else {
            refuse(dial.id)
            return
        }
        let queue = DispatchQueue(label: "agent-os.mac-server")
        let local = NWConnection(
            host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: UInt16(dial.port))!, using: .tcp)
        let opening = Opening()
        let give: @Sendable (Bool) -> Void = { [self] ready in
            guard opening.settle() else { return }
            local.stateUpdateHandler = nil
            guard ready else {
                local.cancel()
                refuse(dial.id)
                return
            }
            let vm = NWConnection(
                host: NWEndpoint.Host(address), port: NWEndpoint.Port(rawValue: UInt16(port))!, using: .tcp)
            ForwardedConnection(
                inbound: local, outbound: vm,
                tunnel: PortForward.Tunnel(target: "mac-dial:\(dial.id)", secret: secret),
                queue: queue, inboundStarted: true
            ).start()
        }
        local.stateUpdateHandler = { state in
            switch state {
            case .ready: give(true)
            // Nothing answers after all (the server stopped a moment ago).
            case .waiting, .failed, .cancelled: give(false)
            default: break
            }
        }
        local.start(queue: queue)
        queue.asyncAfter(deadline: .now() + 3) { give(false) }
    }

    /// The address to connect to for this dial, or nil when no server on the
    /// port runs from a folder the person picked for this agent.
    private func host(for dial: Dial) -> String? {
        let folders = Self.foldersWithWorktrees(home, agent: dial.agent)
        guard !folders.isEmpty else { return nil }
        let own = getpid()
        let theirs = listeners(port: dial.port).filter { listener in
            guard listener.pid != own, let directory = Self.workingDirectory(listener.pid) else { return false }
            return folders.contains { Self.isInside(directory, $0) }
        }
        guard !theirs.isEmpty else { return nil }
        return Self.connectAddress(theirs.map(\.address))
    }

    private func refuse(_ id: String) {
        guard let url = URL(string: "http://\(address):\(port)/preview/mac/dials/\(id)/refuse") else { return }
        var request = URLRequest(url: url, timeoutInterval: 5)
        request.httpMethod = "POST"
        request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        // No answer to wait for: a dial nobody refuses runs out by itself.
        URLSession.shared.dataTask(with: request).resume()
    }

    // MARK: for the web app's list

    /// Servers on this Mac that run from a folder the person picked for an
    /// agent, one row per agent, as the web app lists programs on a port
    /// (`/preview/ports`, through the bridge). Their port on this Mac is the
    /// one the agent's browser uses.
    func listed() -> [PreviewPorts.Listed] {
        let approved = Self.approvedWithWorktrees(home)
        guard !approved.isEmpty else { return [] }
        let own = getpid()
        var rows: [PreviewPorts.Listed] = []
        var seen = Set<String>()
        let table = Self.processTable()
        let protecting = CodingRuns.shared.runningPids().union([own])
        lock.lock()
        let looks = idle
        let launchd = leftToLaunchd
        lock.unlock()
        for listener in listeners(port: nil) where listener.pid != own {
            guard let directory = Self.workingDirectory(listener.pid) else { continue }
            let agents = approved.sorted(by: { $0.key < $1.key })
                .filter { $0.value.contains(where: { Self.isInside(directory, $0) }) }
            // Claude Code or Codex listening for itself is not a server to open or to stop.
            guard !agents.isEmpty, !Self.isCodingTool(Self.processArguments(listener.pid)?.arguments ?? [])
            else { continue }
            let startedBy = Self.runMarks(of: listener.pid, folders: { approved[$0] ?? [] })
            let startedAt = Self.process(listener.pid)?.startedAt
            let key = startedAt.map { "\(listener.pid):\($0)" }
            for (agent, folders) in agents {
                guard seen.insert("\(listener.port) \(agent)").inserted else { continue }
                let command = Self.commandLine(listener.pid)
                // What Stop would end: the server, its workers and the commands that only run it.
                let sizes = Self.stopTargets(
                    listener: listener.pid, table: table, folders: folders, protected: protecting,
                    directory: Self.workingDirectory, arguments: { Self.processArguments($0)?.arguments ?? [] }
                ).compactMap(Self.footprint)
                // When it stops if nothing uses it: only one a run of this agent started, while unused.
                let look = key.flatMap { looks[$0] }
                let stopsAt: Int64? =
                    if startedBy?.agent == agent, let key, let look, !look.used, !launchd.contains(key) {
                        Int64((look.lastUsed.timeIntervalSince1970 + idleLimit) * 1000)
                    } else { nil }
                rows.append(PreviewPorts.Listed(
                    port: listener.port, macPort: listener.port, name: Self.processName(listener.pid),
                    command: command, cwd: directory, agentSlug: agent, onMac: true,
                    startedAt: startedAt,
                    // Only on that agent's own row: a chat of one agent is no other agent's.
                    threadId: startedBy?.agent == agent ? startedBy?.chat : nil,
                    memoryBytes: sizes.isEmpty ? nil : sizes.reduce(0, +),
                    idleStopAt: stopsAt))
            }
        }
        return rows.sorted { $0.port < $1.port }
    }

    // MARK: stopping a server nothing uses

    /// Looks every `idleEvery` for servers nothing uses, until cancelled.
    func watchIdle() async {
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: UInt64(idleEvery * 1_000_000_000))
            if Task.isCancelled { return }
            // Off the async threads: a look runs `lsof`, and a Stop waits seconds.
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.global(qos: .utility).async {
                    self.lookForUnused()
                    continuation.resume()
                }
            }
        }
    }

    /// One look: each server a coding run started (it carries
    /// `codingRunMark`, and runs from a folder picked for that run's agent)
    /// is stopped once nothing has used it for `idleLimit`. Used means a
    /// connection is open to one of its ports (a page in the person's
    /// browser holds one while it is open, and so does the agent's browser
    /// through `serve`), or a coding run of that agent is going on now (of
    /// its chat, when the server says which chat started it). The clock
    /// starts when the server is first seen. A server the person started in
    /// their own terminal has no mark and is never stopped here, and one
    /// launchd keeps running is said once and left alone.
    func lookForUnused(now: Date = Date()) {
        let approved = Self.approvedWithWorktrees(home)
        let own = getpid()
        var servers: [String: (ports: [Int], agent: String, chat: String?)] = [:]
        if !approved.isEmpty {
            for listener in Self.lsof(port: nil) where listener.pid != own {
                guard let marks = Self.runMarks(of: listener.pid, folders: { approved[$0] ?? [] }),
                    let folders = approved[marks.agent],
                    let directory = Self.workingDirectory(listener.pid),
                    folders.contains(where: { Self.isInside(directory, $0) }),
                    !Self.isCodingTool(Self.processArguments(listener.pid)?.arguments ?? []),
                    let process = Self.process(listener.pid)
                else { continue }
                let key = "\(process.pid):\(process.startedAt)"
                var server = servers[key] ?? ([], marks.agent, marks.chat)
                if !server.ports.contains(listener.port) { server.ports.append(listener.port) }
                servers[key] = server
            }
        }
        let open = servers.isEmpty ? [:] : Self.establishedPorts()
        let runs = CodingRuns.shared.runningFor()
        var due: [(key: String, port: Int, agent: String, unused: TimeInterval)] = []
        lock.lock()
        for key in idle.keys where servers[key] == nil { idle[key] = nil }
        leftToLaunchd = leftToLaunchd.filter { servers[$0] != nil }
        for (key, server) in servers {
            let running = runs.contains { run in
                run.agent == server.agent && (server.chat == nil || run.chat == nil || run.chat == server.chat)
            }
            let used = running || server.ports.contains { (open[$0] ?? 0) > 0 }
            let last = used ? now : (idle[key]?.lastUsed ?? now)
            idle[key] = (last, used)
            let unused = now.timeIntervalSince(last)
            if !used, unused >= idleLimit, !leftToLaunchd.contains(key), let port = server.ports.min() {
                due.append((key, port, server.agent, unused))
            }
        }
        lock.unlock()
        for server in due {
            let outcome = stop(port: server.port, agent: server.agent, protecting: CodingRuns.shared.runningPids())
            lock.lock()
            if case .supervised = outcome { leftToLaunchd.insert(server.key) } else { idle[server.key] = nil }
            lock.unlock()
            let minutes = Int(server.unused / 60)
            let said: String
            switch outcome {
            case .stopped: said = "stopped it"
            case .nothing: said = "it was gone"
            case .supervised(let label): said = "left it running: launchd runs it as the job \(label) and would start it again"
            case .restarted: said = "it ended and something started it again"
            case .running: said = "it is still running after it was ended"
            }
            FileHandle.standardError.write(Data(
                "agent-os-vm: the server on port \(server.port) (\(server.agent)) was unused for \(minutes) min: \(said)\n".utf8))
        }
    }

    /// How many connections are open to each port on this Mac, counted on
    /// the server's end only (`lsof`, `parseEstablished`).
    static func establishedPorts() -> [Int: Int] {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        process.arguments = ["-nP", "-iTCP", "-sTCP:ESTABLISHED", "-Fn"]
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return [:] }
        let deadline = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 5, execute: deadline)
        let data = (try? output.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        deadline.cancel()
        return parseEstablished(String(decoding: data, as: UTF8.self))
    }

    /// `lsof -F n` for connections: an `n<local address>:<port>-><remote address>:<port>`
    /// line for each. A connection between two programs on this Mac is listed
    /// at both ends; only the end whose own port is the port counts, the
    /// server's. The other end's port is one the system picked, which nothing
    /// listens on.
    static func parseEstablished(_ text: String) -> [Int: Int] {
        var open: [Int: Int] = [:]
        for line in text.split(separator: "\n") where line.hasPrefix("n") {
            let name = line.dropFirst()
            guard let arrow = name.range(of: "->") else { continue }
            let local = name[..<arrow.lowerBound]
            guard let colon = local.lastIndex(of: ":"), let port = Int(local[local.index(after: colon)...]),
                (1...65_535).contains(port)
            else { continue }
            open[port, default: 0] += 1
        }
        return open
    }

    /// The memory a process holds, as Activity Monitor counts it (its
    /// footprint), in bytes; nil for a process this person cannot look at.
    static func footprint(_ pid: pid_t) -> Int64? {
        var usage = rusage_info_v4()
        let result = withUnsafeMutablePointer(to: &usage) { pointer in
            pointer.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
        }
        return result == 0 ? Int64(clamping: usage.ri_phys_footprint) : nil
    }

    // MARK: stopping a server

    /// One process, as much of it as stopping a server needs.
    struct Proc: Sendable, Equatable {
        var pid: pid_t
        var parent: pid_t
        /// Its process group: a command typed in a terminal, or started by a
        /// coding tool, is usually a group of its own.
        var group: pid_t
        /// When it started, in milliseconds since 1970. With the pid it names
        /// one process: a pid alone can be given out again.
        var startedAt: Int64
    }

    /// What a coding run started on this Mac carries in its environment, and
    /// everything it starts with it: the agent the run is for
    /// (CodingRuns.swift). Read back from a server to tell one an agent's run
    /// started from one the person started themselves.
    static let codingRunMark = "AGENT_OS_CODING_RUN"
    /// Beside it, the chat the run was for: the web app's chat list shows a
    /// server on the chat that started it. Only shown, never trusted: what a
    /// server may do and who may stop it is decided by its folder.
    static let codingChatMark = "AGENT_OS_CODING_CHAT"

    /// What Stop came to.
    enum StopOutcome: Equatable, Sendable {
        /// It is gone: nothing from the agent's folders listens on the port.
        case stopped
        /// Nothing on that port runs from a folder picked for the agent.
        case nothing
        /// launchd runs it as this job and would start it again, so nothing was signalled.
        case supervised(label: String)
        /// It ended, and something started it again on the same port.
        case restarted
        /// Still running after it was asked and then ended.
        case running

        /// As the bridge answers the web app (`POST /preview/stop`). An older
        /// web app reads only `stopped`.
        var answer: [String: Any] {
            switch self {
            case .stopped: return ["stopped": true]
            case .nothing: return ["stopped": false]
            case .supervised(let label): return ["stopped": false, "reason": "supervised", "label": label]
            case .restarted: return ["stopped": false, "reason": "restarted"]
            case .running: return ["stopped": false, "reason": "running"]
            }
        }
    }

    /// The Stop button of the web app's list: ends the server on `port` that
    /// runs from a folder picked for `agent`, and nothing else. Who that is
    /// is worked out here from the port, never taken from the request.
    /// `protecting` are the coding runs going on now, which a Stop never ends.
    ///
    /// It answers once it knows: the server is asked to stop, ended if it has
    /// not within `stopGrace`, and the port is looked at again a moment later.
    /// A signal sent is not a server stopped: one that something starts again
    /// (a supervisor, a script in a loop) is back on its port within that
    /// moment, and saying "stopped" would be wrong.
    func stop(port: Int, agent: String, protecting: Set<pid_t>) -> StopOutcome {
        let folders = Self.foldersWithWorktrees(home, agent: agent)
        guard !folders.isEmpty, (1...65_535).contains(port) else { return .nothing }
        let targets = Self.targets(of: Self.lsof(port: port), folders: folders, protecting: protecting)
        guard !targets.isEmpty else { return .nothing }
        if let label = Self.supervisor(of: targets, jobs: jobs()) { return .supervised(label: label) }
        for target in targets { kill(target.pid, SIGTERM) }
        Self.end(targets, within: stopGrace)
        defer {
            lock.lock()
            looked = [:]
            lock.unlock()
        }
        // What had to be ended goes within a moment of that.
        let deadline = Date().addingTimeInterval(1)
        while Date() < deadline, targets.contains(where: Self.isRunning) { Thread.sleep(forTimeInterval: 0.05) }
        guard !targets.contains(where: Self.isRunning) else { return .running }
        Thread.sleep(forTimeInterval: stopSettle)
        return Self.targets(of: Self.lsof(port: port), folders: folders, protecting: protecting).isEmpty ? .stopped : .restarted
    }

    /// The app is quitting: asks every server a coding run started to stop
    /// (it carries `codingRunMark`, and still runs from a folder picked for
    /// that agent). Returns what was asked, for `end(_:within:)` once the
    /// coding runs themselves have been stopped. A server the person started
    /// in their own terminal carries no mark and goes on. So does a server
    /// that is one of macOS's own programs (`/usr/bin/ruby`): macOS does not
    /// say what those were started with. It stays in the list, with its Stop.
    static func askServersOfCodingRunsToStop(
        home: Home, protecting: Set<pid_t>, jobs: [pid_t: String] = launchdJobs()
    ) -> [Proc] {
        let asked = serversOfCodingRuns(home: home, protecting: protecting, jobs: jobs)
        for target in asked { kill(target.pid, SIGTERM) }
        return asked
    }

    /// The processes quitting asks to stop: every server whose coding run is
    /// known (`runMarks`) and that still runs from a folder picked for that
    /// run's agent, with what `stopTargets` adds to each. One that launchd
    /// runs as a job is left out and said: a signal would only make launchd
    /// start it again, and removing the job is the person's to do.
    static func serversOfCodingRuns(home: Home, protecting: Set<pid_t>, jobs: [pid_t: String]) -> [Proc] {
        let approved = Self.approvedWithWorktrees(home)
        guard !approved.isEmpty else { return [] }
        var asked: [Proc] = []
        for listener in lsof(port: nil) {
            guard let agent = runMarks(of: listener.pid, folders: { approved[$0] ?? [] })?.agent,
                let folders = approved[agent]
            else { continue }
            let found = targets(of: [listener], folders: folders, protecting: protecting)
            if let label = supervisor(of: found, jobs: jobs) {
                FileHandle.standardError.write(Data(
                    "agent-os-vm: the server on port \(listener.port) is left running: launchd runs it as the job \(label) and would start it again\n".utf8))
                continue
            }
            for target in found where !asked.contains(target) {
                asked.append(target)
            }
        }
        return asked
    }

    /// Waits up to `seconds` for what was asked to stop, then stops what is left.
    static func end(_ targets: [Proc], within seconds: TimeInterval) {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline, targets.contains(where: isRunning) {
            Thread.sleep(forTimeInterval: 0.05)
        }
        end(targets)
    }

    /// Stops the ones still running. Only the same process: not whatever got its pid since.
    private static func end(_ targets: [Proc]) {
        for target in targets where isRunning(target) {
            kill(target.pid, SIGKILL)
        }
    }

    /// Whether this very process is still there: the same number and the same
    /// start. One that has ended and only waits to be collected is not.
    static func isRunning(_ target: Proc) -> Bool {
        process(target.pid)?.startedAt == target.startedAt
    }

    /// The processes to end for these listeners: those that run from one of
    /// `folders`, each with what `stopTargets` adds to it.
    private static func targets(of listeners: [Listener], folders: [String], protecting: Set<pid_t>) -> [Proc] {
        let own = getpid()
        let theirs = Set(listeners.map(\.pid)).filter { pid in
            guard pid != own, let directory = workingDirectory(pid) else { return false }
            return folders.contains { isInside(directory, $0) }
        }
        guard !theirs.isEmpty else { return [] }
        let table = processTable()
        var found: [Proc] = []
        for pid in theirs.sorted() {
            let pids = stopTargets(
                listener: pid, table: table, folders: folders, protected: protecting.union([own]),
                directory: workingDirectory, arguments: { processArguments($0)?.arguments ?? [] })
            for target in pids {
                guard let process = table.first(where: { $0.pid == target }), !found.contains(process) else { continue }
                found.append(process)
            }
        }
        return found
    }

    /// Which processes to end so the server `listener` holds is gone and stays
    /// gone: what it started (deepest first), itself, and then the commands
    /// that exist only to run it (`pnpm dev` around `next dev` around the
    /// server). A wrapper left behind keeps its terminal, and some start the
    /// server again.
    ///
    /// Going up stops early rather than late. A parent is ended only when it
    /// is in the server's own process group (so never the shell of a terminal
    /// the person typed the command in, which gives each command its own
    /// group), has nothing else running under it, runs from one of `folders`
    /// too, and is neither protected (a coding run going on now, this app)
    /// nor Claude Code or Codex by its command line. Nothing is ended when
    /// the listener itself is one of those.
    static func stopTargets(
        listener: pid_t, table: [Proc], folders: [String], protected: Set<pid_t>,
        directory: (pid_t) -> String?, arguments: (pid_t) -> [String]
    ) -> [pid_t] {
        var known: [pid_t: Proc] = [:]
        var children: [pid_t: [pid_t]] = [:]
        for process in table {
            known[process.pid] = process
            children[process.parent, default: []].append(process.pid)
        }
        guard listener > 1, let server = known[listener], !protected.contains(listener),
            !isCodingTool(arguments(listener))
        else { return [] }

        var targets: [pid_t] = []
        var seen: Set<pid_t> = [listener]
        func below(_ pid: pid_t) {
            for child in (children[pid] ?? []).sorted() where !protected.contains(child) && seen.insert(child).inserted {
                below(child)
                targets.append(child)
            }
        }
        below(listener)
        targets.append(listener)

        var at = server
        while let parent = known[at.parent], parent.pid > 1, !protected.contains(parent.pid),
            parent.group == server.group, (children[parent.pid] ?? []).count == 1,
            seen.insert(parent.pid).inserted,
            let runsFrom = directory(parent.pid), folders.contains(where: { isInside(runsFrom, $0) }),
            !isCodingTool(arguments(parent.pid))
        {
            targets.append(parent.pid)
            at = parent
        }
        return targets
    }

    /// Whether a command line is Claude Code or Codex itself: started by its
    /// own name, or as the script a `node` runs.
    static func isCodingTool(_ arguments: [String]) -> Bool {
        arguments.prefix(2).contains { argument in
            CodingPolicy.tools.contains(URL(fileURLWithPath: argument).lastPathComponent)
        }
    }

    /// The agent whose coding run started a process with this environment, or nil.
    static func codingRunAgent(_ environment: [String]) -> String? {
        let prefix = codingRunMark + "="
        guard let entry = environment.first(where: { $0.hasPrefix(prefix) }) else { return nil }
        let agent = String(entry.dropFirst(prefix.count))
        return agent.isEmpty ? nil : agent
    }

    /// The chat whose coding run started a process with this environment, or nil.
    static func codingRunChat(_ environment: [String]) -> String? {
        let prefix = codingChatMark + "="
        guard let entry = environment.first(where: { $0.hasPrefix(prefix) }) else { return nil }
        let chat = String(entry.dropFirst(prefix.count))
        return isChatId(chat) ? chat.lowercased() : nil
    }

    /// A chat's id: a UUID, as the web app writes it.
    static func isChatId(_ text: String) -> Bool {
        text.utf8.count == 36 && UUID(uuidString: text) != nil
    }

    /// What a coding run left on a process it started: its agent, and its chat when it said one.
    struct RunMarks: Equatable, Sendable {
        var agent: String
        var chat: String?
    }

    static func runMarks(in environment: [String]) -> RunMarks? {
        guard let agent = codingRunAgent(environment) else { return nil }
        return RunMarks(agent: agent, chat: codingRunChat(environment))
    }

    /// How many processes above a server are looked at for its run's marks, at most.
    static let marksFromAbove = 4

    /// The coding run that started the server `listener` holds, or nil.
    ///
    /// The server's own environment decides whenever it can be read, mark or
    /// no mark. It cannot be read for a process that wrote a name over its
    /// own arguments, as Node's `process.title` does and Next.js with it
    /// (`next-server (v…)`): where its environment starts is then not known
    /// (`parseProcessArguments`), and it is not guessed at. For such a server
    /// the marks are read from what started it instead, and only from there:
    /// a parent in the server's own process group (the command it is part
    /// of: `next dev` in front of its server, never the shell of a terminal),
    /// started no later than it, whose own environment can be read, and
    /// which runs from a folder picked for the agent its mark names
    /// (`folders`). The first such parent decides, with a mark or without. A
    /// server that named itself and has nothing in front of it stays without
    /// marks: listed with its Stop, left running when the app quits.
    static func runMarks(
        of listener: pid_t, folders: (String) -> [String],
        process: (pid_t) -> Proc? = MacServers.process,
        environment: (pid_t) -> [String]? = MacServers.knownEnvironment,
        directory: (pid_t) -> String? = MacServers.workingDirectory
    ) -> RunMarks? {
        if let own = environment(listener) { return runMarks(in: own) }
        guard let server = process(listener) else { return nil }
        var at = server
        for _ in 0..<marksFromAbove {
            guard at.parent > 1, let parent = process(at.parent), parent.pid != at.pid,
                parent.group == server.group, parent.startedAt <= at.startedAt
            else { return nil }
            if let theirs = environment(parent.pid) {
                guard let marks = runMarks(in: theirs), let from = directory(parent.pid),
                    folders(marks.agent).contains(where: { isInside(from, $0) })
                else { return nil }
                return marks
            }
            at = parent
        }
        return nil
    }

    /// A process's environment: empty when the system gives none out (a
    /// process of another person's, one of macOS's own programs), nil when it
    /// gave the bytes and they do not say where the environment starts.
    static func knownEnvironment(_ pid: pid_t) -> [String]? {
        guard let read = processArguments(pid) else { return [] }
        return read.environment
    }

    // MARK: servers launchd runs

    /// The job launchd runs one of `targets` as, or nil. Such a server is
    /// not stopped by ending it: launchd starts a job it keeps alive again
    /// at once (`launchctl submit` always asks for that).
    static func supervisor(of targets: [Proc], jobs: [pid_t: String]) -> String? {
        guard !jobs.isEmpty else { return nil }
        return targets.lazy.compactMap { jobs[$0.pid] }.first
    }

    /// The jobs launchd runs for this person now, by the process each runs
    /// as (`launchctl list`). Only read: no job is started, stopped or
    /// removed from here.
    static func launchdJobs() -> [pid_t: String] {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        process.arguments = ["list"]
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return [:] }
        let deadline = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 5, execute: deadline)
        let data = (try? output.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        deadline.cancel()
        return parseJobs(String(decoding: data, as: UTF8.self))
    }

    /// `launchctl list`: a line per job, `<pid or ->`, its last status and
    /// its label, with tabs between. Only the jobs running now.
    static func parseJobs(_ text: String) -> [pid_t: String] {
        var jobs: [pid_t: String] = [:]
        for line in text.split(separator: "\n") {
            let fields = line.split(separator: "\t", maxSplits: 2, omittingEmptySubsequences: false)
            guard fields.count == 3, let pid = pid_t(fields[0]), pid > 1, !fields[2].isEmpty else { continue }
            jobs[pid] = String(fields[2])
        }
        return jobs
    }

    /// Every process this person can look at.
    static func processTable() -> [Proc] {
        let count = proc_listallpids(nil, 0)
        guard count > 0 else { return [] }
        // Room for the ones started between the two calls.
        var pids = [pid_t](repeating: 0, count: Int(count) + 64)
        let filled = proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
        guard filled > 0 else { return [] }
        return pids.prefix(Int(filled)).compactMap { process($0) }
    }

    static func process(_ pid: pid_t) -> Proc? {
        guard pid > 0 else { return nil }
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
        return Proc(
            pid: pid, parent: pid_t(info.pbi_ppid), group: pid_t(info.pbi_pgid),
            startedAt: Int64(info.pbi_start_tvsec) * 1000 + Int64(info.pbi_start_tvusec) / 1000)
    }

    /// A process's arguments and environment, as the kernel keeps them for a
    /// process of this person's.
    static func processArguments(_ pid: pid_t) -> (arguments: [String], environment: [String]?)? {
        var limit: Int32 = 0
        var limitSize = MemoryLayout<Int32>.size
        var ask: [Int32] = [CTL_KERN, KERN_ARGMAX]
        guard sysctl(&ask, 2, &limit, &limitSize, nil, 0) == 0, limit > 0 else { return nil }
        var buffer = [UInt8](repeating: 0, count: Int(limit))
        var size = buffer.count
        var name: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
        guard sysctl(&name, 3, &buffer, &size, nil, 0) == 0, size > 4 else { return nil }
        return parseProcessArguments(Array(buffer.prefix(size)))
    }

    /// What `KERN_PROCARGS2` gives: the count of arguments, the program's
    /// path and the zero bytes that pad it, the arguments, then the
    /// environment up to an empty entry, each ending in a zero byte. After
    /// that come zero bytes and strings the system adds for itself
    /// (`ptr_munge=`, `executable_file=`, …), which are neither.
    ///
    /// The bytes are the process's own memory, and the count is all that
    /// says where its arguments end. A process that writes a name over its
    /// arguments fills the rest of their room with zero bytes (libuv does,
    /// for Node's `process.title`): the count then runs out among those
    /// zeros, and what follows them cannot be told apart, from the bytes
    /// alone, among the environment, arguments left standing, and the
    /// system's own strings when the environment is empty. So nothing after
    /// the zeros is read as the environment. That case is recognised (every
    /// argument after the first is empty, zero bytes follow where the
    /// environment should start, and something follows those) and answered
    /// with `environment: nil`: not known. `runMarks` then asks the process
    /// in front of it. Measured on macOS 27.2 with Node 26 on 2026-12-05.
    static func parseProcessArguments(_ bytes: [UInt8]) -> (arguments: [String], environment: [String]?)? {
        guard bytes.count > 4 else { return nil }
        let count = bytes.withUnsafeBytes { $0.loadUnaligned(as: Int32.self) }
        guard count >= 0 else { return nil }
        var index = 4
        while index < bytes.count, bytes[index] != 0 { index += 1 }
        while index < bytes.count, bytes[index] == 0 { index += 1 }
        func next() -> String? {
            guard index < bytes.count else { return nil }
            var end = index
            while end < bytes.count, bytes[end] != 0 { end += 1 }
            let text = String(decoding: bytes[index..<end], as: UTF8.self)
            index = end + 1
            return text
        }
        var arguments: [String] = []
        for _ in 0..<count {
            guard let argument = next() else { break }
            arguments.append(argument)
        }
        if arguments.count == Int(count), arguments.dropFirst().allSatisfy(\.isEmpty),
            index < bytes.count, bytes[index] == 0, bytes[index...].contains(where: { $0 != 0 })
        {
            return (arguments, nil)
        }
        var environment: [String] = []
        while let entry = next(), !entry.isEmpty { environment.append(entry) }
        return (arguments, environment)
    }

    // MARK: looking at this Mac

    /// Who listens on TCP `port` (every port when nil), from `lsof`. A page
    /// opens several connections at once, so an answer is kept a second.
    private func listeners(port: Int?) -> [Listener] {
        let key = port ?? 0
        lock.lock()
        if let kept = looked[key], Date().timeIntervalSince(kept.at) < 1 {
            lock.unlock()
            return kept.listeners
        }
        lock.unlock()
        let found = Self.lsof(port: port)
        lock.lock()
        looked[key] = (Date(), found)
        lock.unlock()
        return found
    }

    private static func lsof(port: Int?) -> [Listener] {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        process.arguments = ["-nP", port.map { "-iTCP:\($0)" } ?? "-iTCP", "-sTCP:LISTEN", "-Fpn"]
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return [] }
        let deadline = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 5, execute: deadline)
        let data = (try? output.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        deadline.cancel()
        return parseListeners(String(decoding: data, as: UTF8.self))
    }

    /// `lsof -F pn`: a `p<pid>` line, then an `f` and an `n<address>:<port>`
    /// line for each socket it holds.
    static func parseListeners(_ text: String) -> [Listener] {
        var found: [Listener] = []
        var pid: pid_t = 0
        for line in text.split(separator: "\n") {
            if line.hasPrefix("p") {
                pid = pid_t(line.dropFirst()) ?? 0
            } else if line.hasPrefix("n"), pid > 0 {
                let name = line.dropFirst()
                guard let colon = name.lastIndex(of: ":"), let port = Int(name[name.index(after: colon)...]),
                    (1...65_535).contains(port)
                else { continue }
                let listener = Listener(pid: pid, port: port, address: String(name[..<colon]))
                if !found.contains(listener) { found.append(listener) }
            }
        }
        return found
    }

    /// Where to connect for a server listening on these addresses: IPv4's
    /// loopback when it listens there or on every address, IPv6's otherwise.
    static func connectAddress(_ addresses: [String]) -> String {
        addresses.contains { $0 == "*" || $0 == "0.0.0.0" || $0.hasPrefix("127.") } ? "127.0.0.1" : "::1"
    }

    /// The folders picked for `agent`, with their git worktrees
    /// (`CodingPolicy.worktrees`): a server started in a worktree of a
    /// picked folder is that agent's, as one started in the folder is.
    static func foldersWithWorktrees(_ home: Home, agent: String) -> [String] {
        CodingPolicy.withWorktrees(CodingPolicy.readApproved(home.codingFolders)[agent] ?? [])
    }

    /// Every agent's picked folders with their worktrees; agents with none are left out.
    static func approvedWithWorktrees(_ home: Home) -> [String: [String]] {
        CodingPolicy.readApproved(home.codingFolders).filter { !$0.value.isEmpty }.mapValues { CodingPolicy.withWorktrees($0) }
    }

    /// Whether `directory` is `folder` or inside it, both without symlinks.
    static func isInside(_ directory: String, _ folder: String) -> Bool {
        let path = CodingPolicy.canonical(directory)
        let root = CodingPolicy.canonical(folder)
        guard root != "/" else { return false }
        return path == root || path.hasPrefix(root + "/")
    }

    /// The working directory of a process of this person's, or nil.
    static func workingDirectory(_ pid: pid_t) -> String? {
        var info = proc_vnodepathinfo()
        let size = Int32(MemoryLayout<proc_vnodepathinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &info, size) == size else { return nil }
        let path = withUnsafeBytes(of: info.pvi_cdir.vip_path) { raw in
            String(cString: raw.baseAddress!.assumingMemoryBound(to: CChar.self))
        }
        return path.isEmpty ? nil : path
    }

    private static func processName(_ pid: pid_t) -> String {
        var buffer = [UInt8](repeating: 0, count: 256)
        let length = proc_name(pid, &buffer, UInt32(buffer.count))
        guard length > 0 else { return "" }
        return String(decoding: buffer.prefix(Int(length)), as: UTF8.self)
    }

    /// Its command line, shortened, for the list (`ps`, which reads it the system's way).
    private static func commandLine(_ pid: pid_t) -> String {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/ps")
        process.arguments = ["-o", "command=", "-p", String(pid)]
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return "" }
        let data = (try? output.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        let line = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return line.count > 200 ? String(line.prefix(199)) + "…" : line
    }
}

/// Settles a connection's opening once: ready, refused or too slow.
private final class Opening: @unchecked Sendable {
    private let lock = NSLock()
    private var settled = false

    func settle() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if settled { return false }
        settled = true
        return true
    }
}
