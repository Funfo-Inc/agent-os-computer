import Foundation

/// What the web app, inside the VM, needs from the Mac outside it.
///
/// Two things live outside the VM: the agent computer's shell as the web app's
/// own channel (in the cloud that is the provider's exec API; here it is this
/// process, which runs the VM), and the coding tools the person signed in to
/// on the Mac (Codex, Claude Code). The web app reaches both through this
/// service. A coding agent's run in a folder on this Mac is the second kind:
/// the tool runs here, in the folder the person chose (`/host/coding/…`).
///
/// It listens on a socket file that is shared into the web app's container
/// and no other, and every request also needs a secret made at start and
/// given to that container alone. The agent computer has neither.
enum Bridge {
    /// Where the socket file appears inside the web app's container.
    static let guestSocket = "/run/agent-os-bridge.sock"

    /// A short path for the Mac's side: a socket path cannot be long.
    static func hostSocket() -> String {
        URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("agent-os-bridge-\(ProcessInfo.processInfo.processIdentifier).sock").path
    }

    /// `remote`: using this Mac from other devices (RemoteAccess.swift). The
    /// folders a browser that came in there picks are checked against the
    /// browsers it approved (MacFolders.swift).
    static func handler(
        machine: Machine, updater: Updater?, preview: PreviewPorts?, macServers: MacServers?, home: Home,
        sizing: SizeSetting, remote: RemoteAccess, tunnel: RemoteTunnel, restart: @escaping @Sendable () -> Void
    ) -> SocketHTTPServer.Handler {
        { method, path, body in
            do {
                switch (method, path) {
                case ("GET", "/remote"), ("POST", "/remote/turn-on"), ("POST", "/remote/tunnel"),
                    ("POST", "/remote/turn-off"), ("POST", "/remote/devices/remove"):
                    return await remoteAccess(remote, tunnel: tunnel, path, body)
                case ("GET", "/size"), ("POST", "/size"), ("POST", "/size/restart"):
                    return try size(sizing, path, body, restart: restart)
                case ("GET", "/preview/ports"):
                    // The programs agents run on a port, and where each
                    // answers on this Mac (Preview.swift), then the servers on
                    // this Mac agents' browsers reach (MacServers.swift).
                    // Looking at this Mac's processes waits on `lsof`, which
                    // must not hold one of the threads every request shares.
                    guard let preview else { return json(404, ["error": "not found"]) }
                    let onMac = await withCheckedContinuation { continuation in
                        DispatchQueue.global(qos: .userInitiated).async {
                            continuation.resume(returning: macServers?.listed() ?? [])
                        }
                    }
                    return (200, await preview.list(adding: onMac))
                case ("POST", "/preview/stop"):
                    // The Stop button of that list, for a server on this Mac:
                    // only one that listens on the port from a folder picked
                    // for the agent named. (A program inside the agent
                    // computer is stopped there, asked by the web app.) The
                    // answer comes once it is known whether the server is
                    // gone: `stopped`, and when it is not, why (`reason`,
                    // with the `label` of the launchd job that runs it).
                    guard let macServers else { return json(404, ["error": "not found"]) }
                    let request = try JSONDecoder().decode(StopRequest.self, from: body)
                    let outcome = await withCheckedContinuation { continuation in
                        DispatchQueue.global(qos: .userInitiated).async {
                            continuation.resume(returning: macServers.stop(
                                port: request.port, agent: request.agentSlug, protecting: CodingRuns.shared.runningPids()))
                        }
                    }
                    return json(200, outcome.answer)
                case ("GET", "/update"), ("POST", "/update/check"), ("POST", "/update/apply"), ("POST", "/update/settings"):
                    return try await update(updater, path, body)
                case ("POST", "/exec"):
                    return try await exec(machine, body)
                case ("POST", "/host/rpc"):
                    return try await rpc(body)
                case ("POST", "/host/run"):
                    return try await run(body)
                case ("POST", "/host/coding/folders"), ("POST", "/host/coding/start"), ("POST", "/host/coding/read"),
                    ("POST", "/host/coding/stop"), ("POST", "/host/coding/worktree"), ("POST", "/host/coding/worktrees"):
                    // Starting asks the person's shell for its settings and
                    // reading waits for output. Neither may hold one of the
                    // few threads every other request shares.
                    return try await withCheckedThrowingContinuation { continuation in
                        DispatchQueue.global(qos: .userInitiated).async {
                            continuation.resume(with: Result { try coding(path, body, home: home) })
                        }
                    }
                case ("POST", "/host/coding/folders/list"), ("POST", "/host/coding/folders/browse"),
                    ("POST", "/host/coding/folders/add"), ("POST", "/host/coding/folders/remove"):
                    // A look can wait on macOS for a while: off the threads
                    // every request shares.
                    let answer = await withCheckedContinuation { continuation in
                        DispatchQueue.global(qos: .userInitiated).async {
                            continuation.resume(returning: MacFolders.answer(
                                path, body, file: home.codingFolders,
                                approved: remote.isOn ? { remote.device(for: $0) != nil } : nil))
                        }
                    }
                    return json(200, answer)
                case ("POST", "/host/github/pulls"):
                    // `gh` waits on GitHub, and first on the person's shell
                    // for its settings: off the threads every request shares.
                    return try await withCheckedThrowingContinuation { continuation in
                        DispatchQueue.global(qos: .utility).async {
                            continuation.resume(with: Result { try githubPulls(body) })
                        }
                    }
                case ("GET", "/host/codex-token"):
                    return codexToken()
                case ("GET", "/host/identity"):
                    return identity()
                default:
                    return json(404, ["error": "not found"])
                }
            } catch {
                return json(500, ["error": "\(error)"])
            }
        }
    }

    // MARK: using this Mac from other devices

    /// What the web app's Settings asks (src/lib/local/remote-access.ts):
    ///
    ///   GET  /remote                    on or off, the address, the browsers, the tunnel
    ///   POST /remote/turn-on            asks on the Mac; a yes gives a `ticket`
    ///   POST /remote/tunnel             { ticket, address, token }: the cloud's answer
    ///   POST /remote/turn-off           off; says the address it had, for the cloud
    ///   POST /remote/devices/remove     { id }
    ///
    /// Turning on is the one thing asked on the Mac itself, in the app: the
    /// web app is reachable from inside the VM, so its asking proves nothing.
    private static func remoteAccess(_ remote: RemoteAccess, tunnel: RemoteTunnel, _ path: String, _ body: Data) async -> (Int, Data) {
        let request = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        switch path {
        case "/remote/turn-on":
            let asked = await remote.askToTurnOn()
            if let ticket = asked.ticket { return json(200, ["ok": true, "ticket": ticket]) }
            return json(200, ["ok": false, "why": asked.why ?? "refused"])
        case "/remote/tunnel":
            guard let ticket = request["ticket"] as? String, let address = request["address"] as? String,
                  let token = request["token"] as? String,
                  remote.setTunnel(ticket: ticket, address: address, token: token)
            else { return json(409, ["error": "Turning this on was not confirmed on the Mac, or the answer came too late."]) }
        case "/remote/turn-off":
            let address = remote.turnOff()
            return json(200, ["ok": true, "address": address ?? NSNull()])
        case "/remote/devices/remove":
            guard let id = request["id"] as? String, remote.removeDevice(id) else {
                return json(404, ["error": "There is no such browser."])
            }
        default:
            break
        }
        return remoteStatus(remote, tunnel: tunnel)
    }

    private static func remoteStatus(_ remote: RemoteAccess, tunnel: RemoteTunnel) -> (Int, Data) {
        let status = remote.status()
        let formatter = ISO8601DateFormatter()
        let state = tunnel.state
        var answer: [String: Any] = [
            "on": status.on,
            "waiting": status.waiting,
            "tunnel": ["state": state.state, "detail": state.detail ?? NSNull()] as [String: Any],
            "devices": status.devices.map { device in
                [
                    "id": device.id, "name": device.name,
                    "approvedAt": formatter.string(from: device.approvedAt),
                    "lastSeen": formatter.string(from: device.lastSeen),
                ]
            },
        ]
        if let address = status.address { answer["address"] = address }
        return json(200, answer)
    }

    private struct StopRequest: Decodable {
        var port: Int
        var agentSlug: String
    }

    // MARK: updates

    private struct UpdateSettings: Decodable {
        var automatic: Bool
    }

    /// What Update.swift knows, and the three things the web app can ask of
    /// it: look now, install, and whether to fetch without being asked. An
    /// app that was not told where its releases are (a development build)
    /// answers `off`.
    private static func update(_ updater: Updater?, _ path: String, _ body: Data) async throws -> (Int, Data) {
        guard let updater else { return json(200, ["phase": "off"]) }
        switch path {
        case "/update/check":
            await updater.check(manual: true)
        case "/update/apply":
            if let refused = await updater.requestApply() { return json(409, ["error": refused]) }
        case "/update/settings":
            await updater.setAutomatic(try JSONDecoder().decode(UpdateSettings.self, from: body).automatic)
        default:
            break
        }
        return (200, try JSONEncoder().encode(await updater.status()))
    }

    // MARK: the VM's size

    private struct SizeChoice: Decodable {
        var memoryGb: Int
    }

    /// The VM's size (Sizing.swift): what it runs at, what the next start
    /// will use, and what this Mac may pick. The web app checks that the
    /// person asking is the agent computer's owner before it asks.
    ///
    ///   GET  /size           where it stands
    ///   POST /size           { memoryGb }: the size the next start uses
    ///   POST /size/restart   stop the VM cleanly and start again at it
    private static func size(
        _ sizing: SizeSetting, _ path: String, _ body: Data, restart: @escaping @Sendable () -> Void
    ) throws -> (Int, Data) {
        do {
            switch path {
            case "/size":
                guard !body.isEmpty else { return (200, try JSONEncoder().encode(sizing.status())) }
                let choice = try JSONDecoder().decode(SizeChoice.self, from: body)
                return (200, try JSONEncoder().encode(try sizing.choose(memoryGb: choice.memoryGb)))
            default:
                let status = sizing.status()
                guard sizing.source != .flags else {
                    throw SizeRefused("This copy was started with a fixed size (--cpus / --memory-gb).")
                }
                // Answer first: the restart stops this service with the VM.
                Task.detached {
                    try? await Task.sleep(for: .milliseconds(300))
                    restart()
                }
                return (200, try JSONEncoder().encode(status))
            }
        } catch let refused as SizeRefused {
            return json(409, ["error": refused.description])
        }
    }

    // MARK: the agent computer's shell

    private struct ExecRequest: Decodable {
        var argv: [String]
        var input: String?
        var timeoutSeconds: Int?
    }

    /// Run `argv` as root in the agent computer, with `input` on its stdin.
    private static func exec(_ machine: Machine, _ body: Data) async throws -> (Int, Data) {
        let request = try JSONDecoder().decode(ExecRequest.self, from: body)
        guard !request.argv.isEmpty else { return json(400, ["error": "argv is empty"]) }
        let result = try await machine.exec(
            Stack.computer,
            request.argv,
            input: request.input.map { Data($0.utf8) },
            timeout: Int64(request.timeoutSeconds ?? 120)
        )
        return json(200, ["stdout": result.stdout, "stderr": result.stderr, "exitCode": Int(result.code)])
    }

    // MARK: the coding tools on the Mac

    /// The tools this service will start, and with which arguments. Nothing else.
    private static let allowed: [String: [[String]]] = [
        "codex": [["app-server"]],
        "claude": [["--version"], ["auth", "status", "--json"]],
    ]

    /// Tools a development run asks to be treated as missing, so the screens
    /// of a Mac without them can be looked at on a Mac that has them:
    /// `AGENT_OS_HIDE_TOOLS=codex,claude` (`local/mac/dev.sh --new-user` sets
    /// it). It can only hide a tool, never add one.
    private static let hidden: Set<String> = Set(
        (ProcessInfo.processInfo.environment["AGENT_OS_HIDE_TOOLS"] ?? "")
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces) }
    )

    /// A tool on PATH, or where its installers put it. An app opened from the
    /// Finder has a bare PATH. `path` is another PATH to look along first: the
    /// person's own shell's, for a coding run (CodingRuns.swift).
    static func find(_ tool: String, path: String? = nil) -> String? {
        if hidden.contains(tool) { return nil }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let directories =
            (path ?? "").split(separator: ":").map(String.init)
            + (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
            + ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "\(home)/.npm-global/bin", "\(home)/.bun/bin"]
        return directories.map { "\($0)/\(tool)" }.first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    private static func displayPath(_ path: String) -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return path.hasPrefix(home + "/") ? "~" + path.dropFirst(home.count) : path
    }

    private struct RunRequest: Decodable {
        var tool: String
        var args: [String]
    }

    /// Run an allowed tool to the end and return what it printed.
    private static func run(_ body: Data) async throws -> (Int, Data) {
        let request = try JSONDecoder().decode(RunRequest.self, from: body)
        guard allowed[request.tool]?.contains(request.args) == true else { return json(400, ["error": "not allowed"]) }
        guard let binary = find(request.tool) else { return json(200, ["installed": false]) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: binary)
        process.arguments = request.args
        let out = Pipe()
        process.standardOutput = out
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        try process.run()
        let deadline = Task {
            try await Task.sleep(nanoseconds: 15_000_000_000)
            if process.isRunning { process.terminate() }
        }
        let data = (try? out.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        deadline.cancel()
        return json(200, [
            "installed": true,
            "path": displayPath(binary),
            "stdout": String(decoding: data, as: UTF8.self),
            "exitCode": Int(process.terminationStatus),
        ])
    }

    private struct RPCRequest: Decodable {
        var tool: String
        var args: [String]
        /// Lines to write to the tool, one JSON message each.
        var lines: [String]
        /// Stop when the tool answers the message with this id.
        var untilId: Int
    }

    /// Start a tool that speaks JSON lines, send it `lines`, and return what it
    /// answers up to the reply to `untilId`. The tool is stopped afterwards.
    private static func rpc(_ body: Data) async throws -> (Int, Data) {
        let request = try JSONDecoder().decode(RPCRequest.self, from: body)
        guard allowed[request.tool]?.contains(request.args) == true else { return json(400, ["error": "not allowed"]) }
        guard let binary = find(request.tool) else { return json(200, ["installed": false]) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: binary)
        process.arguments = request.args
        let input = Pipe(), output = Pipe()
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        try process.run()
        let deadline = Task {
            try await Task.sleep(nanoseconds: 15_000_000_000)
            if process.isRunning { process.terminate() }
        }
        defer {
            deadline.cancel()
            if process.isRunning { process.terminate() }
        }
        // The tool answers in order, and keeps reading while its input stays open.
        try input.fileHandleForWriting.write(contentsOf: Data((request.lines.joined(separator: "\n") + "\n").utf8))

        var answers: [String] = []
        var pending = Data()
        var answered = false
        // `availableData` returns what has arrived so far; a sized read would
        // wait for the tool to close before returning anything.
        reading: while true {
            let chunk = output.fileHandleForReading.availableData
            if chunk.isEmpty { break }
            pending.append(chunk)
            while let newline = pending.firstIndex(of: 0x0A) {
                let line = String(decoding: pending[pending.startIndex..<newline], as: UTF8.self)
                pending.removeSubrange(pending.startIndex...newline)
                answers.append(line)
                if let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
                    (object["id"] as? Int) == request.untilId
                {
                    answered = true
                    break reading
                }
            }
        }
        return json(200, ["installed": true, "path": displayPath(binary), "answered": answered, "lines": answers])
    }

    // MARK: coding runs in a folder on this Mac

    private struct CodingRequest: Decodable {
        var agent: String?
        var tool: String?
        var args: [String]?
        var folder: String?
        /// The chat the run is for (the pass's thread id): its servers say so in the web app's list.
        var threadId: String?
        /// What the tool reads on its standard input (the task), as base64.
        var stdin: String?
        /// API key on for this message: the agent computer's relay key for its
        /// Anthropic key (CodingPolicy.withClaudeApiKey). Claude Code only.
        var claudeApiKey: String?
        /// The worktree of the folder the run starts in, by its folder's name
        /// only (CodingWorktrees.swift). Absent: the folder itself.
        var worktree: String?
        var id: String?
        var offset: Int?
        var errOffset: Int?
        var waitMs: Int?
    }

    /// Claude Code or Codex in a folder the person chose for a coding agent:
    /// the folders, start, read what it wrote, stop. What may run is decided
    /// in CodingRuns.swift and CodingPolicy.swift, not by the caller. A
    /// refusal is an answer (`ok: false`, a `code`, a `message` for the agent),
    /// not an error: the web app passes it on as it is.
    private static func coding(_ path: String, _ body: Data, home: Home) throws -> (Int, Data) {
        let request = try JSONDecoder().decode(CodingRequest.self, from: body)
        switch path {
        case "/host/coding/folders":
            let approved = CodingPolicy.readApproved(home.codingFolders)
            return json(200, ["ok": true, "folders": approved[request.agent ?? ""] ?? []])
        case "/host/coding/start":
            guard let tool = request.tool, let folder = request.folder, let agent = request.agent else {
                return json(400, ["error": "tool, folder and agent are required"])
            }
            do {
                let id = try CodingRuns.shared.start(
                    home: home, tool: tool, arguments: request.args ?? [], folder: folder, agent: agent,
                    chat: request.threadId, input: Data(base64Encoded: request.stdin ?? "") ?? Data(),
                    claudeApiKey: request.claudeApiKey, worktree: request.worktree)
                // `claudeApiKey: true` says the run is on the key, and
                // `worktree` that it started in that worktree: the web app
                // stops a run started by an app that did not say so.
                var answer: [String: Any] = ["ok": true, "id": id]
                if request.claudeApiKey != nil { answer["claudeApiKey"] = true }
                if let worktree = request.worktree { answer["worktree"] = worktree }
                return json(200, answer)
            } catch let refusal as CodingRuns.Refused {
                return json(200, ["ok": false, "code": refusal.code, "message": refusal.message])
            }
        case "/host/coding/worktree":
            // Before anything starts: whether a run for this pass can start
            // in the worktree it names. The web app asks this when it gives
            // the pass and again before each run, and an app without this
            // path answers 404, so a worktree is never quietly ignored.
            guard let folder = request.folder, let agent = request.agent, let worktree = request.worktree else {
                return json(400, ["error": "folder, agent and worktree are required"])
            }
            guard let directory = CodingPolicy.approved(folder, agent: agent, in: CodingPolicy.readApproved(home.codingFolders)) else {
                return json(200, [
                    "ok": false, "code": "not_approved",
                    "message": "This folder is not on this agent's list on this Mac any more. Ask the person to pick it again with the folder button beside the message box, then call mac_folder_open again.",
                ])
            }
            let resolution = CodingWorktrees.resolve(worktree, of: directory)
            if let refusal = CodingWorktrees.refusal(resolution, name: worktree) {
                return json(200, ["ok": false, "code": refusal.code, "message": refusal.message])
            }
            return json(200, ["ok": true, "worktree": worktree])
        case "/host/coding/worktrees":
            // The worktrees this agent's runs for the chat started in, by
            // name and branch, for the web app's chat list. Never a path.
            guard let agent = request.agent, let chat = request.threadId else {
                return json(400, ["error": "agent and threadId are required"])
            }
            let listed = CodingWorktrees.listed(
                agent: agent, chat: chat, approved: CodingPolicy.readApproved(home.codingFolders), in: home.codingWorktrees)
            return json(200, ["ok": true, "worktrees": listed])
        case "/host/coding/read":
            guard let id = request.id,
                  let answer = CodingRuns.shared.read(
                    id: id, offset: request.offset ?? 0, errorOffset: request.errOffset ?? 0, waitMs: request.waitMs ?? 0)
            else { return json(200, ["ok": false, "code": "unknown_run", "message": "That run is not known on this Mac any more."]) }
            return json(200, answer)
        default:
            return json(200, ["ok": CodingRuns.shared.stop(id: request.id ?? "")])
        }
    }

    // MARK: pull requests, as the Mac's GitHub CLI sees them

    private struct PullRef: Decodable {
        var repository: String
        var number: Int
    }

    private struct PullsRequest: Decodable {
        var pulls: [PullRef]
    }

    /// `owner/name` as GitHub allows them, the same rule as the web app's
    /// `isGithubRepository`.
    private static let repositoryPattern = try! NSRegularExpression(
        pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,99}/(?!\\.{1,2}$)[A-Za-z0-9._-]{1,100}$")

    private final class Answers: @unchecked Sendable {
        private let lock = NSLock()
        private var items: [Int: [String: Any]] = [:]
        func set(_ index: Int, _ answer: [String: Any]) {
            lock.lock()
            items[index] = answer
            lock.unlock()
        }
        func all() -> [[String: Any]] {
            lock.lock()
            defer { lock.unlock() }
            return items.keys.sorted().compactMap { items[$0] }
        }
    }

    /// Where pull requests a coding chat mentions stand, for its row in the
    /// chat list. The Mac's own Claude Code and Codex open their pull requests
    /// with the Mac's `gh`, so the same `gh` is asked, as the person signed it
    /// in. Only the state goes back: the sign-in stays with `gh`. At most six,
    /// each `gh api repos/<owner>/<name>/pulls/<number>` and nothing else. A
    /// Mac without `gh`, or a pull request it cannot read, answers with
    /// nothing for it, and the chat list shows that one without a state.
    private static func githubPulls(_ body: Data) throws -> (Int, Data) {
        let request = try JSONDecoder().decode(PullsRequest.self, from: body)
        let pulls = request.pulls.filter { pull in
            let range = NSRange(pull.repository.startIndex..., in: pull.repository)
            return (1...9_999_999_999).contains(pull.number)
                && repositoryPattern.firstMatch(in: pull.repository, range: range) != nil
        }.prefix(6)
        var environment = CodingRuns.shared.shellEnvironment()
        guard let gh = find("gh", path: environment["PATH"]) else {
            return json(200, ["installed": false, "pulls": [Any]()])
        }
        environment["GH_PROMPT_DISABLED"] = "1"
        environment["GH_NO_UPDATE_NOTIFIER"] = "1"
        let answers = Answers()
        let list = Array(pulls)
        let shared = environment
        DispatchQueue.concurrentPerform(iterations: list.count) { index in
            let pull = list[index]
            guard let state = pullState(gh: gh, environment: shared, path: "repos/\(pull.repository)/pulls/\(pull.number)")
            else { return }
            answers.set(index, ["repository": pull.repository, "number": pull.number, "state": state])
        }
        return json(200, ["installed": true, "pulls": answers.all()])
    }

    /// GitHub's answer for one pull request, read the way the web app reads it
    /// (`pullRequestStateFromGithub`): merged first, since a merged pull
    /// request is also "closed" there.
    private static func pullState(gh: String, environment: [String: String], path: String) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: gh)
        process.arguments = ["api", path]
        process.environment = environment
        let out = Pipe()
        process.standardOutput = out
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return nil }
        let deadline = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 10, execute: deadline)
        let data = (try? out.fileHandleForReading.readToEnd()) ?? Data()
        process.waitUntilExit()
        deadline.cancel()
        guard process.terminationStatus == 0,
            let pull = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        if pull["merged"] as? Bool == true { return "merged" }
        if let mergedAt = pull["merged_at"] as? String, !mergedAt.isEmpty { return "merged" }
        switch pull["state"] as? String {
        case "closed": return "closed"
        case "open": return pull["draft"] as? Bool == true ? "draft" : "open"
        default: return nil
        }
    }

    /// The access token Codex keeps for its ChatGPT sign-in, read as it is.
    /// Nothing here renews it: Codex does that itself when asked through
    /// `/host/rpc` (see src/lib/local/codex-cli.ts for why).
    private static func codexToken() -> (Int, Data) {
        // A hidden Codex has no sign-in either.
        if hidden.contains("codex") { return json(200, ["signedIn": false]) }
        let environment = ProcessInfo.processInfo.environment
        let codexHome = environment["CODEX_HOME"].flatMap { $0.isEmpty ? nil : $0 }
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".codex").path
        guard let data = FileManager.default.contents(atPath: "\(codexHome)/auth.json"),
            let file = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let tokens = file["tokens"] as? [String: Any],
            let accessToken = tokens["access_token"] as? String, !accessToken.isEmpty
        else { return json(200, ["signedIn": false]) }
        var answer: [String: Any] = ["signedIn": true, "accessToken": accessToken]
        if let accountId = tokens["account_id"] as? String { answer["accountId"] = accountId }
        return json(200, answer)
    }

    // MARK: this Mac and its person

    /// What macOS calls this Mac and the person signed in to it, and the
    /// language they use. The web app runs in Linux inside the VM, where its
    /// own hostname and user say nothing about either. The welcome screen
    /// fills its boxes from this (src/lib/local/host-identity.ts). Empty
    /// values are sent as they are; the web app owns the fallbacks.
    private static func identity() -> (Int, Data) {
        json(200, [
            "computerName": Host.current().localizedName ?? "",
            "fullName": NSFullUserName(),
            "shortName": NSUserName(),
            "language": Locale.preferredLanguages.first ?? "",
        ])
    }

    private static func json(_ status: Int, _ object: [String: Any]) -> (Int, Data) {
        (status, (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8))
    }
}
