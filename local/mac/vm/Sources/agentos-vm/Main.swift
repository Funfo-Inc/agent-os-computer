import Containerization
import ContainerizationOCI
import Foundation

/// agentos-vm up --home <folder> [--release <address>] [--cpus N] [--memory-gb N]
/// agentos-vm setup --home <folder> --release <address>
/// agentos-vm exec --home <folder> -- <command> [arguments...]
///
/// `up` starts the stack in one VM and keeps it running until this process is
/// asked to stop (Ctrl-C, or a TERM signal), then shuts the VM down cleanly.
/// With `--release`, it first fetches whatever the folder lacks for a start
/// (the kernel, the images) from that release: a web address or a folder on
/// this Mac (see Release.swift). A folder that lacks nothing asks it nothing.
///
/// `setup` does only that fetching, and starts nothing.
///
/// `--stop-with <process id>` makes `up` stop, as if asked to, when that
/// process ends. The Mac app gives its own id, so a VM never outlives an app
/// that was force-quit or crashed (LeftOver.swift).
///
/// The VM's size is the person's choice, saved in `size.json` and read at
/// every start (Sizing.swift); without one it is 4 processors and 6 GB.
/// `--cpus` and `--memory-gb` fix it for this run instead, and the app then
/// cannot change it.
///
/// The front door also has the remote entrance on port 3120, inside the VM,
/// for a browser on another device that this Mac approved; it lets nothing
/// through while using this Mac from other devices is off, and the tunnel
/// runs only while it is on (RemoteAccess.swift, RemoteTunnel.swift). Lines
/// that begin `REMOTE ` are for the Mac app, which answers on this tool's
/// input.
///
/// `--no-ports` runs the VM without taking this Mac's addresses (3110, 55331,
/// 8190): the stack is then reached
/// at the VM's own address only, which the web app's pages do not expect. It
/// is for trying a second copy while another one is running, as when an
/// update is tested beside the app in use.
///
/// With `--updates <address>`, `up` also looks there for a newer release, and
/// installs one when the person asks (Update.swift). `--release-key <key>`
/// is the public half of the key a list from the web must be signed with
/// (ReleaseKey.swift), and `--app-version` is the Mac app's own version, for
/// a release that needs a newer app.
///
/// `start-up-image --out <folder>` saves the VM's own start-up image as files,
/// for making a release.
///
/// `exec` runs one command as root in the agent computer of a running `up`, for
/// finding out what is wrong inside it. It reaches the bridge through
/// `bridge.json`, which `up` writes into the folder (readable by this Mac's
/// user only, like `secrets.json` next to it) and removes when it stops.
@main
struct Main {
    static func main() async {
        do {
            try await run()
        } catch {
            say("agentos-vm: \(error)")
            exit(1)
        }
    }

    static func run() async throws {
        var arguments = Array(CommandLine.arguments.dropFirst())
        if arguments.first == "exec" {
            try await execInComputer(Array(arguments.dropFirst()))
            return
        }
        if arguments.first == "start-up-image" {
            try await saveStartUpImage(Array(arguments.dropFirst()))
            return
        }
        if arguments.first == "release-key" {
            try ReleaseKey.command(Array(arguments.dropFirst()))
            return
        }
        let command = arguments.first
        guard command == "up" || command == "setup" || command == "update" else {
            say("usage: agentos-vm up --home <folder> [--release <address>] [--updates <address>] [--cpus N] [--memory-gb N]")
            say("       agentos-vm setup --home <folder> --release <address>")
            say("       agentos-vm update status|check|prepare|swap|commit|undo --home <folder> [--updates <address>]")
            say("       agentos-vm exec --home <folder> -- <command> [arguments...]")
            say("       agentos-vm release-key new | public | sign <release.json> | verify <release.json> --release-key <key>")
            say("       agentos-vm release-key sign-installer <dmg> | verify-installer <dmg> <signature> --release-key <key>")
            exit(2)
        }
        arguments.removeFirst()
        func option(_ name: String) -> String? {
            guard let index = arguments.firstIndex(of: name), index + 1 < arguments.count else { return nil }
            return arguments[index + 1]
        }
        guard let homePath = option("--home") else { throw VMError("--home <folder> is required") }
        let home = Home(root: URL(fileURLWithPath: homePath, isDirectory: true))
        try home.prepare()
        // One VM per folder. A copy started while the last one is still
        // shutting its VM down (Quit, then open again at once) waits for it
        // instead of failing on the ports and disks it still holds. Released
        // by the system when this process exits, however it exits.
        try waitForFolder(home, stopLeftOver: command == "up")
        let secrets = try Secrets.loadOrCreate(at: home.secrets)
        // The public half of the key our release lists are signed with. An app
        // built with one uses no list from the web that is not signed with it.
        let key = try ReleaseKey.publicKey(option("--release-key"))

        // Made new at every start: only this process and the web app's container hold it.
        let bridgeSecret = randomHex(32)
        // Made new at every start too, for the front door and the web app
        // alone: what says a request came from the Mac, not from inside the
        // VM, where an agent's commands run (front-door.conf).
        let enterSecret = randomHex(32)
        let bridgeSocket = Bridge.hostSocket()
        // How big the VM is: the flags, else the person's choice, else the standard size.
        let mac = MacSize.here()
        let flagCpus = option("--cpus").flatMap(Int.init)
        let flagMemory = option("--memory-gb").flatMap(Int.init)
        let flags = flagCpus == nil && flagMemory == nil
            ? nil
            : VMSize(cpus: flagCpus ?? Sizing.standard.cpus, memoryGb: flagMemory ?? Sizing.standard.memoryGb)
        let (size, sizeSource) = Sizing.atStart(flags: flags, saved: Sizing.saved(at: home.size), on: mac)
        let sizing = SizeSetting(running: size, source: sizeSource, mac: mac, file: home.size)
        // Using this Mac from other devices (RemoteAccess.swift): the remote
        // entrance is always there inside the VM, and lets nothing through
        // while it is off. The trial's password file of step 2 is not read.
        let remote = RemoteAccess(file: home.remoteAccess)
        let remoteEntrance = RemoteEntrance.make()
        if FileManager.default.fileExists(atPath: home.remoteTrial.path) {
            say("REMOTE: remote-trial.json is no longer read; turn on using this Mac from other devices in Settings")
        }
        let containers = try Stack.dataStack(secrets: secrets, remote: remoteEntrance, enterSecret: enterSecret)
            + Stack.app(
                secrets: secrets, bridgeSocket: bridgeSocket, bridgeSecret: bridgeSecret, enterSecret: enterSecret,
                computerMemoryMb: Sizing.computerMemoryMb(size))

        // Why this process stops: it was asked to (Ctrl-C, or a TERM signal),
        // or an update is ready and the person asked for it.
        let (stopRequested, stopper) = AsyncStream<Stop>.makeStream()

        // Where newer releases are looked for. Without it, nothing looks.
        var updater: Updater?
        if let updates = option("--updates"), !updates.isEmpty {
            // A release packed in the app has most of a newer one's files already.
            let packed = option("--release").flatMap { location -> URL? in
                guard let address = try? Setup.address(of: location), address.isFileURL else { return nil }
                return address.deletingLastPathComponent()
            }
            updater = Updater(
                home: home, source: updates, packed: packed, key: key, appVersion: option("--app-version"),
                containers: containers, restart: { stopper.yield(.update) })
        }
        if command == "update" {
            try await updateByHand(arguments, home: home, updater: updater)
            return
        }

        // Until the VM starts, Ctrl-C or a TERM signal ends this process at
        // once, as it always did: a download goes on from where it stopped,
        // and an update that was being put in place is taken back at the next
        // start. A start that follows an update inherits "ignore" for both
        // signals from the process it replaced, so say it again.
        for number in [SIGINT, SIGTERM] { signal(number, SIG_DFL) }
        // The Mac app reads what this tool says through a pipe. If the app is
        // killed, the next line written would end this process (SIGPIPE), and
        // with it the VM, whatever it was doing: a stop asked for afterwards
        // never got as far as closing the database. Ignore it; `say` drops a
        // line nobody reads.
        signal(SIGPIPE, SIG_IGN)
        // The app says who it is, and this process stops when the app ends
        // without having stopped it (LeftOver.swift). Set up here and not
        // earlier: a start that follows an update ignores TERM until the two
        // lines above, and the stop is a TERM to ourselves.
        if let owner = option("--stop-with").flatMap({ pid_t($0) }) { LeftOver.stopWith(owner) }

        // An update the person asked for is put in place here, with nothing
        // running. Whether it stays is decided below, by whether it starts.
        let applied = command == "up" ? try UpdateApply.begin(home) : nil
        if let applied { say(#"UPDATE {"phase":"applying","version":"\#(applied.to.version)"}"#) }

        let started = Date()
        let machine: Machine
        let bridge: SocketHTTPServer
        let entrance: SocketHTTPServer
        let tunnel: RemoteTunnel
        let preview: PreviewPorts?
        let macServers: MacServers?
        do {
            if let release = option("--release") {
                try await Setup.fill(home: home, containers: containers.map(\.name), from: release, key: key)
            } else if command == "setup" {
                throw VMError("--release <address> is required")
            }
            if command == "setup" { return }
            say("The VM gets \(size.cpus) processors and \(size.memoryGb) GB of memory (\(sizeSource.rawValue); this Mac has \(mac.cpus) and \(mac.memoryGb) GB)")
            machine = try await Machine(
                home: home,
                cpus: size.cpus,
                memoryGb: size.memoryGb,
                containers: containers
            )
            // The programs agents run on a port, carried to this Mac like
            // the app's own addresses, so not when those are not carried.
            preview = arguments.contains("--no-ports")
                ? nil
                : PreviewPorts(address: machine.address, port: Ports.agentComputer, secret: secrets.runtimeSecret)
            // The other way: servers on this Mac, from a folder picked for a
            // coding agent, for that agent's browser in the VM.
            macServers = arguments.contains("--no-ports")
                ? nil
                : MacServers(address: machine.address, port: Ports.agentComputer, secret: secrets.runtimeSecret, home: home)
            // The tunnel reaches the remote entrance at the VM's own address,
            // which nothing outside this Mac reaches.
            tunnel = RemoteTunnel(home: home, origin: "http://\(machine.address):\(Ports.remoteEntrance)")
            remote.changed = { [weak remote] in tunnel.want(remote?.tunnel) }
            // Listening before the VM starts, so the socket files are there to share.
            bridge = try SocketHTTPServer(
                path: bridgeSocket, secret: bridgeSecret,
                handler: Bridge.handler(
                    machine: machine, updater: updater, preview: preview, macServers: macServers, home: home,
                    sizing: sizing, remote: remote, tunnel: tunnel, restart: { stopper.yield(.resize) }))
            bridge.start()
            entrance = try SocketHTTPServer(
                path: remoteEntrance.socket, secret: remoteEntrance.secret, handler: remote.gatewayHandler())
            entrance.start()
            // The Mac app's answers to what it was asked on the Mac.
            remote.listen()
            try writeBridgeInfo(home.bridgeInfo, socket: bridgeSocket, secret: bridgeSecret)
            // From here on, stop the VM cleanly when asked to stop: the
            // database must close its files.
            for number in [SIGINT, SIGTERM] {
                signal(number, SIG_IGN)
                let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
                source.setEventHandler { stopper.yield(.asked) }
                source.resume()
                Signals.sources.append(source)
            }
            do {
                try await machine.boot()
                say("The VM is up at \(machine.address) (\(seconds(since: started)) s)")
                // Before any container that keeps data starts: its disk is
                // not mounted yet, which is the only time it can be checked.
                await machine.checkDisks()
                try await DataStack.start(on: machine, secrets: secrets)
                say("The data stack answers (\(seconds(since: started)) s)")
                try await AppStack.start(on: machine, secrets: secrets)
                say("The web app and the agent computer answer (\(seconds(since: started)) s)")
                machine.dropKeptCopies()
            } catch {
                bridge.stop()
                entrance.stop()
                await machine.stop()
                throw error
            }
        } catch {
            try? FileManager.default.removeItem(at: home.bridgeInfo)
            guard applied != nil else { throw error }
            // The new release did not start. Put the old one back, with the
            // data as it was, and start that.
            say(#"UPDATE {"phase":"undoing"}"#)
            UpdateApply.rollback(home, reason: "\(error)")
            startAgain()
        }
        defer { try? FileManager.default.removeItem(at: home.bridgeInfo) }
        if let applied {
            // It started: the new release is this Mac's release now.
            UpdateApply.commit(home, applied)
            say("Agent OS is now \(applied.to.version)")
        }

        // The addresses the browser uses, carried from this Mac into the VM.
        // If something else holds a port (the Docker edition, say), the VM
        // still runs and is reachable at its own address.
        var forwards: [PortForward] = []
        var taken: [Int] = []
        let carried = arguments.contains("--no-ports")
            ? []
            : [(Ports.web, Ports.web), (Ports.dataAPI, Ports.dataAPI), (Ports.agentComputerOnMac, Ports.agentComputer)]
        for (port, inVM) in carried {
            do {
                let forward = try PortForward(port: port, to: machine.address, port: inVM)
                forward.start()
                forwards.append(forward)
            } catch {
                taken.append(port)
            }
        }
        if !taken.isEmpty {
            // Without its addresses the app cannot be used from this Mac. Say so
            // in one line a program can look for, and stop.
            say("PORTS IN USE: \(taken.map(String.init).joined(separator: ", "))")
            forwards.forEach { $0.stop() }
            bridge.stop()
            entrance.stop()
            await machine.stop()
            throw VMError("another program on this Mac is using port \(taken.map(String.init).joined(separator: ", ")), which Agent OS needs")
        }
        let clock = Task { await Clock.run(web: "http://\(machine.address):\(Ports.web)", secret: secrets.cronSecret) }
        let looking = updater.map { updater in Task { await updater.run() } }
        let previewing = preview.map { preview in Task { await preview.run() } }
        let serving = macServers.map { servers in Task { await servers.run() } }
        // A server a coding run started stops once nothing has used it for an hour.
        let idling = macServers.map { servers in Task { await servers.watchIdle() } }
        say("Agent OS is running: http://\(carried.isEmpty ? machine.address : "127.0.0.1"):\(Ports.web)")
        if let open = remote.tunnel {
            say("REMOTE: this Mac can be used from other devices at \(open.address)")
            tunnel.want(open)
        }

        var why = Stop.asked
        for await reason in stopRequested {
            why = reason
            break
        }
        if why == .resize {
            // Said before the VM stops, so the app shows why its page went away.
            let next = sizing.status().next
            say(#"RESTART {"reason":"size","cpus":\#(next.cpus),"memoryGb":\#(next.memoryGb)}"#)
        }
        say("Stopping")
        clock.cancel()
        looking?.cancel()
        previewing?.cancel()
        serving?.cancel()
        idling?.cancel()
        await preview?.stop()
        tunnel.stop()
        forwards.forEach { $0.stop() }
        bridge.stop()
        entrance.stop()
        // A dev server a coding run started on this Mac stops when the app is
        // quit, like the run: nobody is left to look at it, and it would hold
        // its port until the Mac restarts. Asked before the runs are stopped,
        // while it can still be seen who started what. Not on an update's
        // restart, which the person is still sitting in front of.
        let servers = why == .asked && macServers != nil
            ? MacServers.askServersOfCodingRunsToStop(home: home, protecting: CodingRuns.shared.runningPids())
            : []
        // A coding run on this Mac is this process's child, not the VM's.
        CodingRuns.shared.stopAll()
        MacServers.end(servers, within: 1.5)
        await machine.stop()
        if why == .update {
            // The new disks are put in place by the start that follows.
            say(#"UPDATE {"phase":"restarting"}"#)
            try? FileManager.default.removeItem(at: home.bridgeInfo)
            startAgain()
        }
        if why == .resize {
            // The start that follows reads the new size from `size.json`.
            try? FileManager.default.removeItem(at: home.bridgeInfo)
            startAgain()
        }
    }

    enum Stop: Sendable {
        /// Ctrl-C, a TERM signal, or the app quitting.
        case asked
        /// An update is ready and the person asked for it.
        case update
        /// The person picked a new size and asked to restart into it.
        case resize
    }

    /// This process again, from its first line, with the same arguments. An
    /// update restarts this way and not by starting the VM a second time in
    /// the same process: nothing of the last VM is left over, and whoever
    /// started this tool (the Mac app) still holds the same process.
    static func startAgain() -> Never {
        // The new start takes the folder's lock itself.
        if Signals.folderLock >= 0 { close(Signals.folderLock) }
        let path = Bundle.main.executablePath ?? CommandLine.arguments[0]
        let argv: [UnsafeMutablePointer<CChar>?] = CommandLine.arguments.map { strdup($0) } + [nil]
        execv(path, argv)
        say("agentos-vm: could not start again: \(String(cString: strerror(errno)))")
        exit(1)
    }

    /// `agentos-vm update <step> --home <folder> [--updates <address>]`: the
    /// steps of an update one at a time, with no VM, for looking at one by
    /// hand. `up` does all of them by itself.
    ///
    ///   status    what is installed, what is ready, how the last update went
    ///   check     read the list and say what it would change
    ///   prepare   fetch a newer release and unpack it beside the disks in use
    ///   swap      put it in place, as the next start would
    ///   commit    keep it          (what a start does when the release starts)
    ///   undo      put the old disks and the data back   (when it does not)
    static func updateByHand(_ arguments: [String], home: Home, updater: Updater?) async throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .prettyPrinted]
        func show(_ value: some Encodable) throws {
            FileHandle.standardOutput.write(try encoder.encode(value) + Data("\n".utf8))
        }
        func theUpdater() throws -> Updater {
            guard let updater else { throw VMError("--updates <address> is required") }
            return updater
        }
        switch arguments.first {
        case "status":
            struct Status: Encodable {
                var installed: Installed?
                var ready: UpdateApply.Ready?
                var last: UpdateApply.Result?
                var beingTried: Bool
            }
            try show(Status(
                installed: Installed.read(home), ready: UpdateApply.Ready.read(home), last: UpdateApply.lastResult(home),
                beingTried: FileManager.default.fileExists(atPath: UpdateFiles.journal(home).path)))
        case "check":
            let updater = try theUpdater()
            // As the timer looks: a release that was taken back stays taken back.
            await updater.check(manual: false, fetch: false)
            try show(await updater.status())
        case "prepare":
            let updater = try theUpdater()
            await updater.check(manual: true, fetch: true)
            while await updater.isBusy() { try await Task.sleep(for: .milliseconds(300)) }
            let status = await updater.status()
            try show(status)
            if status.phase == .failed { exit(1) }
        case "swap":
            guard UpdateApply.Ready.read(home) != nil else { throw VMError("no update is ready in \(home.root.path)") }
            FileManager.default.createFile(atPath: UpdateFiles.applyMarker(home).path, contents: Data())
            guard let journal = try UpdateApply.begin(home) else { throw VMError("the update was not put in place") }
            try show(journal)
        case "commit", "undo":
            guard let data = try? Data(contentsOf: UpdateFiles.journal(home)),
                  let journal = try? JSONDecoder().decode(UpdateApply.Journal.self, from: data)
            else { throw VMError("no update is being tried in \(home.root.path)") }
            if arguments.first == "commit" {
                UpdateApply.commit(home, journal)
            } else {
                UpdateApply.rollback(home, reason: "undone by hand")
            }
            try show(Installed.read(home))
        default:
            throw VMError("usage: agentos-vm update status|check|prepare|swap|commit|undo --home <folder> [--updates <address>]")
        }
    }

    /// Holds an exclusive lock on the folder for the life of this process.
    ///
    /// With `stopLeftOver` (a start, not a step done by hand), a tool that
    /// holds the folder and that nobody owns any more is asked to stop, and
    /// ended after a minute if it has not: see LeftOver.swift.
    static func waitForFolder(_ home: Home, stopLeftOver: Bool) throws {
        let path = home.root.appendingPathComponent(".lock").path
        let descriptor = open(path, O_CREAT | O_RDWR, 0o600)
        guard descriptor >= 0 else { throw VMError("could not open \(path)") }
        let deadline = Date().addingTimeInterval(90)
        var said = false
        var asked: (pid: pid_t, at: Date)?
        var ended = false
        while flock(descriptor, LOCK_EX | LOCK_NB) != 0 {
            if stopLeftOver, asked == nil, let pid = LeftOver.holding(home, lock: descriptor) {
                say("Stopping the Agent OS that was left running")
                kill(pid, SIGTERM)
                asked = (pid, Date())
                said = true
            } else if let asked, !ended, Date().timeIntervalSince(asked.at) > 60, LeftOver.isLeftOver(asked.pid, home) {
                // What the Mac app does to a VM that does not stop on Quit.
                say("It has not stopped after a minute: ending it")
                kill(asked.pid, SIGKILL)
                ended = true
            }
            guard Date() < deadline else {
                close(descriptor)
                throw VMError("another Agent OS is still running from \(home.root.path)")
            }
            if !said {
                say("Waiting for the last Agent OS to stop")
                said = true
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        LeftOver.record(holder: descriptor)
        // Kept open on purpose: closing it would release the lock.
        Signals.folderLock = descriptor
    }

    /// Readable by this Mac's user only: whoever has it can run commands in the agent computer.
    static func writeBridgeInfo(_ url: URL, socket: String, secret: String) throws {
        let data = try JSONSerialization.data(withJSONObject: ["socket": socket, "secret": secret])
        FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
        try data.write(to: url)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    /// `agentos-vm start-up-image --out <folder>`: the VM's own start-up image
    /// as files, for a release (`local/mac/release.sh`). Docker cannot fetch
    /// this image, because it is not built the way Docker expects, so the tool
    /// that uses it fetches it.
    static func saveStartUpImage(_ arguments: [String]) async throws {
        guard let index = arguments.firstIndex(of: "--out"), index + 1 < arguments.count else {
            throw VMError("usage: agentos-vm start-up-image --out <folder>")
        }
        let out = URL(fileURLWithPath: arguments[index + 1], isDirectory: true)
        let scratch = FileManager.default.temporaryDirectory
            .appendingPathComponent("agentos-start-up-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let store = try ImageStore(path: scratch)
        _ = try await store.pull(reference: Machine.initImage, platform: .current)
        try await store.save(references: [Machine.initImage], out: out, platform: .current)
    }

    /// `agentos-vm exec --home <folder> -- <command> ...`: prints what the command printed and exits with its code.
    static func execInComputer(_ arguments: [String]) async throws {
        guard let homeIndex = arguments.firstIndex(of: "--home"), homeIndex + 1 < arguments.count,
              let dash = arguments.firstIndex(of: "--"), dash + 1 < arguments.count
        else { throw VMError("usage: agentos-vm exec --home <folder> -- <command> [arguments...]") }
        let home = Home(root: URL(fileURLWithPath: arguments[homeIndex + 1], isDirectory: true))
        guard let data = try? Data(contentsOf: home.bridgeInfo),
              let info = try JSONSerialization.jsonObject(with: data) as? [String: String],
              let socket = info["socket"], let secret = info["secret"]
        else { throw VMError("Agent OS is not running from \(home.root.path)") }
        let body = try JSONSerialization.data(withJSONObject: ["argv": Array(arguments[(dash + 1)...]), "timeoutSeconds": 120])
        let response = try SocketHTTPClient.post(socket: socket, path: "/exec", secret: secret, body: body)
        guard let result = try JSONSerialization.jsonObject(with: response) as? [String: Any] else {
            throw VMError("the bridge answered something unexpected")
        }
        if let error = result["error"] as? String { throw VMError(error) }
        FileHandle.standardOutput.write(Data(((result["stdout"] as? String) ?? "").utf8))
        FileHandle.standardError.write(Data(((result["stderr"] as? String) ?? "").utf8))
        exit(Int32((result["exitCode"] as? Int) ?? 1))
    }

    static func seconds(since date: Date) -> String {
        String(format: "%.1f", Date().timeIntervalSince(date))
    }
}

enum Signals {
    nonisolated(unsafe) static var sources: [DispatchSourceSignal] = []
    nonisolated(unsafe) static var folderLock: Int32 = -1
}
