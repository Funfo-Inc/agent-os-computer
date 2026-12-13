import CryptoKit
import Darwin
import Foundation

/// The tunnel that carries this Mac's address to its remote entrance
/// (RemoteAccess.swift): Cloudflare's own `cloudflared`, run on this Mac with
/// the key the cloud made for this Mac's tunnel and nothing else.
///
/// It is not packed in the app: it is fetched the first time it is needed,
/// from Cloudflare's releases on GitHub, at one version, and used only if it
/// is exactly the file this tool expects (its SHA-256, here). It is kept in
/// `<home>/tools/`. Cloudflare signs it with its own Developer ID.
///
/// It sends what arrives at the address to the remote entrance at the VM's
/// own address (port 3120), which nothing outside this Mac reaches. The key
/// is handed to it in its environment, never on its command line, where
/// other accounts on this Mac could read it. While it is on, it is started
/// again whenever it ends.
final class RemoteTunnel: @unchecked Sendable {
    static let version = "2026.11.2"
    static let download = URL(string: "https://github.com/cloudflare/cloudflared/releases/download/\(version)/cloudflared-darwin-arm64.tgz")!
    /// The archive, as GitHub lists it (`digest`).
    static let archiveSHA256 = "f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55"
    /// The program inside it, as Cloudflare's release notes list it.
    static let programSHA256 = "8654fbdc9057f3e13e95f7892f417f8643113bee1b91ee2388fd0acb05210d55"

    enum State: Equatable {
        case off
        case fetching
        case connecting
        case connected
        case failed(String)

        var name: String {
            switch self {
            case .off: return "off"
            case .fetching: return "fetching"
            case .connecting: return "connecting"
            case .connected: return "connected"
            case .failed: return "failed"
            }
        }
    }

    private let home: Home
    private let origin: String
    private let lock = NSLock()
    private var process: Process?
    private var wanted: (address: String, token: String)?
    private var current: State = .off
    private var detail: String?
    private var attempts = 0
    private var generation = 0
    /// Cloudflare no longer knows the key (the tunnel was deleted): not
    /// started again until the address or the key changes.
    private var refused = false

    /// `origin`: the remote entrance as this Mac reaches it, `http://<the VM's address>:3120`.
    init(home: Home, origin: String) {
        self.home = home
        self.origin = origin
    }

    var program: URL { home.root.appendingPathComponent("tools/cloudflared-\(Self.version)/cloudflared") }
    private var pidFile: URL { home.root.appendingPathComponent("tunnel.pid") }
    private var log: URL { home.logs.appendingPathComponent("tunnel.log") }

    var state: (state: String, detail: String?) {
        lock.lock()
        defer { lock.unlock() }
        if case .failed(let why) = current { return ("failed", why) }
        return (current.name, detail)
    }

    private func set(_ state: State) {
        lock.lock()
        current = state
        lock.unlock()
    }

    /// Runs the tunnel for this address and key, or stops it (nil). Called at
    /// start and whenever either changes.
    func want(_ tunnel: (address: String, token: String)?) {
        lock.lock()
        let same = wanted?.address == tunnel?.address && wanted?.token == tunnel?.token
        wanted = tunnel
        generation += 1
        let mine = generation
        let running = process
        process = nil
        attempts = 0
        refused = false
        lock.unlock()
        if same, running?.isRunning == true {
            lock.lock()
            process = running
            lock.unlock()
            return
        }
        if let running { Self.end(running) }
        guard tunnel != nil else {
            set(.off)
            try? FileManager.default.removeItem(at: pidFile)
            return
        }
        Task.detached { [weak self] in await self?.run(generation: mine) }
    }

    func stop() { want(nil) }

    private func stillWanted(_ generation: Int) -> (address: String, token: String)? {
        lock.lock()
        defer { lock.unlock() }
        return self.generation == generation ? wanted : nil
    }

    private func run(generation: Int) async {
        do {
            if !FileManager.default.isExecutableFile(atPath: program.path) {
                set(.fetching)
                try await fetch()
            }
        } catch {
            say("REMOTE: could not fetch the tunnel program: \(error)")
            if stillWanted(generation) != nil { set(.failed("Could not download what this needs. Check the internet connection.")) }
            return
        }
        while let tunnel = stillWanted(generation) {
            set(.connecting)
            let ended = await runOnce(tunnel, generation: generation)
            guard stillWanted(generation) != nil else { return }
            if lock.withLock({ refused }) {
                say("REMOTE: Cloudflare no longer knows this tunnel; it stays off until it is turned on again")
                return
            }
            let wait = lock.withLock { () -> Int in
                attempts += 1
                return min(60, 2 << min(attempts, 5))
            }
            say("REMOTE: the tunnel ended (\(ended)); starting it again in \(wait) s")
            try? await Task.sleep(for: .seconds(wait))
        }
    }

    /// One run of the program, until it ends. Returns how it ended.
    private func runOnce(_ tunnel: (address: String, token: String), generation: Int) async -> String {
        Self.endLeftOver(pidFile: pidFile, program: program)
        let process = Process()
        process.executableURL = program
        process.arguments = [
            "tunnel", "--no-autoupdate", "--loglevel", "info", "--metrics", "127.0.0.1:0",
            "run", "--url", origin,
        ]
        // Its own small environment: the key, and nothing of this process's.
        process.environment = [
            "TUNNEL_TOKEN": tunnel.token,
            "HOME": home.root.appendingPathComponent("tools").path,
            "PATH": "/usr/bin:/bin",
        ]
        process.standardInput = FileHandle.nullDevice
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        try? FileManager.default.createDirectory(at: home.logs, withIntermediateDirectories: true)
        let logHandle = Self.appendHandle(log)
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { return }
            try? logHandle?.write(contentsOf: data)
            self?.heard(String(decoding: data, as: UTF8.self), generation: generation)
        }
        let ended = await withCheckedContinuation { (continuation: CheckedContinuation<String, Never>) in
            process.terminationHandler = { finished in
                pipe.fileHandleForReading.readabilityHandler = nil
                try? logHandle?.close()
                continuation.resume(returning: "status \(finished.terminationStatus)")
            }
            do {
                try process.run()
            } catch {
                pipe.fileHandleForReading.readabilityHandler = nil
                try? logHandle?.close()
                continuation.resume(returning: "could not start: \(error.localizedDescription)")
                return
            }
            try? "\(process.processIdentifier)\n".write(to: pidFile, atomically: true, encoding: .utf8)
            let stale = lock.withLock { () -> Bool in
                guard self.generation == generation else { return true }
                self.process = process
                return false
            }
            if stale { Self.end(process) }
        }
        return ended
    }

    private func heard(_ text: String, generation: Int) {
        lock.lock()
        defer { lock.unlock() }
        guard self.generation == generation else { return }
        for line in text.split(separator: "\n") {
            if line.contains("Registered tunnel connection") {
                current = .connected
                attempts = 0
            } else if line.contains("Unauthorized") || line.contains("Invalid tunnel secret") {
                current = .failed("Agent OS Cloud no longer knows this Mac's address. Turn it off and on again.")
                // It would keep asking forever: end it, and the loop
                // above does not start it again.
                refused = true
                if let process { Self.end(process) }
            }
        }
    }

    /// Asks it to stop, and makes it after three seconds.
    private static func end(_ process: Process) {
        guard process.isRunning else { return }
        process.terminate()
        let pid = process.processIdentifier
        DispatchQueue.global().asyncAfter(deadline: .now() + 3) {
            if process.isRunning { kill(pid, SIGKILL) }
        }
    }

    /// One this tool started before and could not stop (the app was force
    /// quit): only if that process is still this program.
    private static func endLeftOver(pidFile: URL, program: URL) {
        guard let text = try? String(contentsOf: pidFile, encoding: .utf8),
              let pid = pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 1
        else { return }
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
        let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
        guard length > 0,
              String(decoding: buffer.prefix(Int(length)).map { UInt8(bitPattern: $0) }, as: UTF8.self)
                == program.resolvingSymlinksInPath().path
        else { return }
        kill(pid, SIGTERM)
    }

    private static func appendHandle(_ url: URL) -> FileHandle? {
        if !FileManager.default.fileExists(atPath: url.path) {
            FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
        }
        guard let handle = try? FileHandle(forWritingTo: url) else { return nil }
        handle.seekToEndOfFile()
        return handle
    }

    /// Downloads the archive, checks both hashes, and puts the program in place.
    private func fetch() async throws {
        let folder = program.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let (downloaded, response) = try await URLSession.shared.download(from: Self.download)
        defer { try? FileManager.default.removeItem(at: downloaded) }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw VMError("GitHub answered \((response as? HTTPURLResponse)?.statusCode ?? 0)")
        }
        guard try Self.sha256(of: downloaded) == Self.archiveSHA256 else {
            throw VMError("the archive is not the one this version of Agent OS expects")
        }
        let unpacked = folder.appendingPathComponent(".unpack-\(randomHex(4))")
        try FileManager.default.createDirectory(at: unpacked, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: unpacked) }
        let tar = Process()
        tar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
        tar.arguments = ["-xzf", downloaded.path, "-C", unpacked.path, "cloudflared"]
        tar.standardOutput = FileHandle.nullDevice
        tar.standardError = FileHandle.nullDevice
        try tar.run()
        tar.waitUntilExit()
        let found = unpacked.appendingPathComponent("cloudflared")
        guard tar.terminationStatus == 0, try Self.sha256(of: found) == Self.programSHA256 else {
            throw VMError("the program in the archive is not the one this version of Agent OS expects")
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: found.path)
        if rename(found.path, program.path) != 0 { throw VMError("could not put the tunnel program in \(folder.path)") }
    }

    static func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
