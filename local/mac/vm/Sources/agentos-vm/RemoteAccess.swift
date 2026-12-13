import CryptoKit
import Foundation

/// Using this Mac from another device: step 3 of docs/plans/mac-remote-access.md.
///
/// The cloud gives this Mac an address (`https://mac-<random>.agent-os.computer`)
/// and a key for its own Cloudflare Tunnel; the tunnel (RemoteTunnel.swift)
/// carries what arrives there to the remote entrance, port 3120 in the VM
/// (Resources/remote-entrance.conf). The entrance lets nothing through
/// without a browser this Mac has approved, and it asks this file which those
/// are, over a socket shared into the gateway's container alone
/// (`gatewayHandler`). The cloud never decides who gets in: a stolen cloud
/// sign-in is not a way into the Mac.
///
/// A new browser is approved once, on this Mac:
///
/// 1. It opens the address. The entrance asks for a pairing (`/pair/start`),
///    shows the browser a code and keeps a secret for it in a cookie.
/// 2. This process tells the Mac app (a `REMOTE` line, see `ask`), which shows
///    the code and what the browser is, with Allow and Don't Allow. The
///    answer comes back on this process's input (`answer`).
/// 3. The browser's page asks until it is answered (`/pair/status`). On Allow
///    it gets the session once, as a cookie, and the device is listed here.
///
/// Sessions are 32 random bytes; only their hashes are kept, in
/// `remote-access.json` (readable by this Mac's user only), with the address
/// and the tunnel's key. A browser unused for 30 days is dropped. Turning it
/// on is asked on the Mac too: anything inside the VM can reach the web app
/// that asks, and an agent must not be able to open the Mac by itself.
final class RemoteAccess: @unchecked Sendable {
    struct Device: Codable, Equatable {
        var id: String
        var name: String
        var tokenHash: String
        var approvedAt: Date
        var lastSeen: Date
    }

    private struct Saved: Codable {
        var address: String?
        var tunnelToken: String?
        var devices: [Device] = []
    }

    /// A browser waiting for an answer.
    private struct Pairing {
        var id: String
        var secretHash: String
        var code: String
        var device: String
        var from: String?
        var askedAt: Date
        var state: State
        enum State: Equatable {
            case waiting
            /// Allowed: the session, until the browser takes it.
            case allowed(token: String)
            case refused
        }
    }

    /// How long a browser may go unused before it must be approved again.
    static let idleLimit: TimeInterval = 30 * 86400
    /// How long a browser waits for an answer.
    static let pairingWaits: TimeInterval = 10 * 60
    /// How many browsers may ask in an hour, so a stranger who learns the
    /// address cannot fill the Mac's screen with requests.
    static let asksPerHour = 10
    /// How long the person has to answer "turn it on?" on the Mac.
    static let confirmWaits: Duration = .seconds(120)
    /// How long a yes to turning on stays good for the web app to bring the
    /// tunnel's key from the cloud.
    static let ticketLasts: TimeInterval = 5 * 60

    let file: URL
    private let lock = NSLock()
    private var saved: Saved
    private var pairings: [String: Pairing] = [:]
    private var asks: [Date] = []
    private var confirmations: [String: CheckedContinuation<Bool, Never>] = [:]
    private var tickets: [String: Date] = [:]
    /// Tells the Mac app something (`REMOTE {...}`): `say` in the tool, a
    /// recorder in the tests.
    private let tell: @Sendable (String) -> Void
    /// Called whenever the address or the tunnel's key change.
    var changed: (@Sendable () -> Void)?
    private let now: @Sendable () -> Date

    init(file: URL, tell: @escaping @Sendable (String) -> Void = { say($0) }, now: @escaping @Sendable () -> Date = { Date() }) {
        self.file = file
        self.tell = tell
        self.now = now
        if let data = try? Data(contentsOf: file), let saved = try? Self.decoder.decode(Saved.self, from: data) {
            self.saved = saved
        } else {
            self.saved = Saved()
        }
    }

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return encoder
    }()

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    /// Written whole, readable by this Mac's user only. Called with the lock held.
    private func save() {
        guard let data = try? Self.encoder.encode(saved) else { return }
        let temporary = file.deletingLastPathComponent().appendingPathComponent(".\(file.lastPathComponent).\(randomHex(4))")
        guard FileManager.default.createFile(atPath: temporary.path, contents: data, attributes: [.posixPermissions: 0o600]) else {
            say("REMOTE: could not write \(file.path)")
            return
        }
        if rename(temporary.path, file.path) != 0 {
            try? FileManager.default.removeItem(at: temporary)
            say("REMOTE: could not write \(file.path)")
        }
    }

    static func hash(_ secret: String) -> String {
        SHA256.hash(data: Data(secret.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    // MARK: On and off

    /// The address and the tunnel's key, while it is on.
    var tunnel: (address: String, token: String)? {
        locked {
            guard let address = saved.address, let token = saved.tunnelToken else { return nil }
            return (address, token)
        }
    }

    var isOn: Bool { tunnel != nil }

    /// Asks the person on the Mac whether to turn it on. A yes gives a ticket
    /// the web app hands back with the tunnel's key (`setTunnel`), once.
    func askToTurnOn() async -> (ticket: String?, why: String?) {
        // One question of this kind at a time: a second ask while the first
        // is on the screen is refused, not queued behind it.
        if locked({ !confirmations.isEmpty }) { return (nil, "busy") }
        let id = randomHex(8)
        let allowed = await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            let added = locked { () -> Bool in
                guard confirmations.isEmpty else { return false }
                confirmations[id] = continuation
                return true
            }
            guard added else {
                continuation.resume(returning: false)
                return
            }
            tell("REMOTE " + Self.json(["ask": ["id": id, "kind": "turn-on"]]))
            Task { [weak self] in
                try? await Task.sleep(for: Self.confirmWaits)
                self?.settle(id, allow: false, timedOut: true)
            }
        }
        guard allowed else { return (nil, "refused") }
        let ticket = randomHex(16)
        locked {
            tickets = tickets.filter { now().timeIntervalSince($0.value) < Self.ticketLasts }
            tickets[ticket] = now()
        }
        return (ticket, nil)
    }

    /// The tunnel's key from the cloud, after a yes on the Mac.
    func setTunnel(ticket: String, address: String, token: String) -> Bool {
        guard Self.usableAddress(address), !token.isEmpty, token.count < 4096,
              token.unicodeScalars.allSatisfy({ $0.isASCII && !CharacterSet.whitespacesAndNewlines.contains($0) })
        else { return false }
        let accepted = locked { () -> Bool in
            guard let given = tickets.removeValue(forKey: ticket), now().timeIntervalSince(given) < Self.ticketLasts else {
                return false
            }
            // Another address is another Mac's, as far as a browser can
            // tell: what was approved for the old one is not carried over.
            if saved.address != address { saved.devices = [] }
            saved.address = address
            saved.tunnelToken = token
            save()
            return true
        }
        if accepted { changed?() }
        return accepted
    }

    /// Off: no address, no key, no browser. Returns the address it had, for
    /// the cloud to delete.
    @discardableResult
    func turnOff() -> String? {
        let (address, asked) = locked { () -> (String?, [String]) in
            let address = saved.address
            let asked = pairings.filter { $0.value.state == .waiting }.map(\.key)
            saved = Saved()
            pairings = [:]
            save()
            return (address, asked)
        }
        // A question still on the Mac's screen answers nothing now.
        for id in asked { tell("REMOTE " + Self.json(["settled": id])) }
        changed?()
        return address
    }

    /// `https://mac-<letters and digits>.<domain>`, nothing more.
    static func usableAddress(_ address: String) -> Bool {
        guard let url = URL(string: address), url.scheme == "https", let host = url.host,
              url.path.isEmpty || url.path == "/", url.query == nil, url.user == nil, url.port == nil
        else { return false }
        let labels = host.split(separator: ".")
        guard labels.count >= 3, let first = labels.first, first.hasPrefix("mac-"), first.count <= 63 else { return false }
        return host.unicodeScalars.allSatisfy { $0.isASCII && (CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == ".") }
    }

    // MARK: Browsers

    struct Status: Encodable {
        var on: Bool
        var address: String?
        var devices: [Listed]
        var waiting: Bool
        struct Listed: Encodable {
            var id: String
            var name: String
            var approvedAt: Date
            var lastSeen: Date
        }
    }

    func status() -> Status {
        locked {
            dropIdle()
            return Status(
                on: saved.address != nil && saved.tunnelToken != nil,
                address: saved.address,
                devices: saved.devices.map { .init(id: $0.id, name: $0.name, approvedAt: $0.approvedAt, lastSeen: $0.lastSeen) },
                waiting: pairings.values.contains { $0.state == .waiting && now().timeIntervalSince($0.askedAt) < Self.pairingWaits })
        }
    }

    /// Called with the lock held.
    private func dropIdle() {
        let before = saved.devices.count
        saved.devices.removeAll { now().timeIntervalSince($0.lastSeen) > Self.idleLimit }
        if saved.devices.count != before { save() }
    }

    func removeDevice(_ id: String) -> Bool {
        locked {
            let before = saved.devices.count
            saved.devices.removeAll { $0.id == id }
            guard saved.devices.count != before else { return false }
            save()
            return true
        }
    }

    /// The approved browser a session belongs to, while it is on. Seeing it
    /// counts as use: kept no more than once an hour, so a page's every
    /// request does not write the file.
    func device(for token: String) -> Device? {
        guard token.count == 64 else { return nil }
        let hash = Self.hash(token)
        return locked {
            guard saved.address != nil, saved.tunnelToken != nil,
                  let index = saved.devices.firstIndex(where: { Self.same($0.tokenHash, hash) })
            else { return nil }
            if now().timeIntervalSince(saved.devices[index].lastSeen) > Self.idleLimit {
                saved.devices.remove(at: index)
                save()
                return nil
            }
            if now().timeIntervalSince(saved.devices[index].lastSeen) > 3600 {
                saved.devices[index].lastSeen = now()
                save()
            }
            return saved.devices[index]
        }
    }

    // MARK: Pairing

    enum PairStart: Equatable {
        case started(id: String, code: String, secret: String)
        /// Another browser is waiting for an answer.
        case busy
        /// Too many asked in the last hour.
        case limit
        case off
    }

    func startPairing(userAgent: String, from: String?) -> PairStart {
        let started = locked { () -> (PairStart, Pairing?) in
            guard saved.address != nil, saved.tunnelToken != nil else { return (.off, nil) }
            let moment = now()
            pairings = pairings.filter { moment.timeIntervalSince($0.value.askedAt) < Self.pairingWaits }
            if pairings.values.contains(where: { $0.state == .waiting }) { return (.busy, nil) }
            asks.removeAll { moment.timeIntervalSince($0) > 3600 }
            if asks.count >= Self.asksPerHour { return (.limit, nil) }
            asks.append(moment)
            let secret = randomHex(32)
            let pairing = Pairing(
                id: randomHex(8), secretHash: Self.hash(secret), code: Self.newCode(),
                device: Self.deviceName(userAgent), from: Self.country(from), askedAt: moment, state: .waiting)
            pairings[pairing.id] = pairing
            return (.started(id: pairing.id, code: pairing.code, secret: secret), pairing)
        }
        if let pairing = started.1 {
            var ask: [String: Any] = ["id": pairing.id, "kind": "pair", "device": pairing.device, "code": pairing.code]
            if let from = pairing.from { ask["from"] = from }
            tell("REMOTE " + Self.json(["ask": ask]))
            let id = pairing.id
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(Self.pairingWaits))
                self?.expire(id)
            }
        }
        return started.0
    }

    enum PairState: Equatable {
        case waiting(code: String)
        /// Allowed: the session, handed out this once.
        case allowed(token: String)
        case refused
        /// Expired, already taken, or never asked.
        case gone
    }

    func pairingState(secret: String) -> PairState {
        let hash = Self.hash(secret)
        return locked {
            guard let (id, pairing) = pairings.first(where: { Self.same($0.value.secretHash, hash) }) else { return .gone }
            if now().timeIntervalSince(pairing.askedAt) >= Self.pairingWaits {
                pairings[id] = nil
                return .gone
            }
            switch pairing.state {
            case .waiting:
                return .waiting(code: pairing.code)
            case .refused:
                pairings[id] = nil
                return .refused
            case .allowed(let token):
                // Listed once the browser has its session, so a browser
                // that never came back for it is not listed at all.
                pairings[id] = nil
                guard saved.address != nil, saved.tunnelToken != nil else { return .gone }
                let moment = now()
                saved.devices.append(Device(
                    id: randomHex(8), name: pairing.device, tokenHash: Self.hash(token), approvedAt: moment, lastSeen: moment))
                save()
                return .allowed(token: token)
            }
        }
    }

    /// The person's answer on the Mac, to a pairing or to turning on.
    func answer(id: String, allow: Bool) {
        settle(id, allow: allow, timedOut: false)
    }

    private func settle(_ id: String, allow: Bool, timedOut: Bool) {
        let outcome = locked { () -> (CheckedContinuation<Bool, Never>?, Bool) in
            if let continuation = confirmations.removeValue(forKey: id) { return (continuation, true) }
            guard var pairing = pairings[id], pairing.state == .waiting else { return (nil, false) }
            if timedOut {
                pairings[id] = nil
                return (nil, true)
            }
            guard allow, saved.address != nil, saved.tunnelToken != nil else {
                pairing.state = .refused
                pairings[id] = pairing
                return (nil, true)
            }
            pairing.state = .allowed(token: randomHex(32))
            pairings[id] = pairing
            return (nil, true)
        }
        outcome.0?.resume(returning: allow && !timedOut)
        // The app takes the question down: answered here, or no longer asked.
        if outcome.1, timedOut { tell("REMOTE " + Self.json(["settled": id])) }
    }

    private func expire(_ id: String) {
        settle(id, allow: false, timedOut: true)
    }

    /// Six digits, shown as `482 913` on both screens.
    static func newCode() -> String {
        var generator = SystemRandomNumberGenerator()
        let number = Int.random(in: 0..<1_000_000, using: &generator)
        let digits = String(format: "%06d", number)
        return "\(digits.prefix(3)) \(digits.suffix(3))"
    }

    /// Two letters, as Cloudflare names the browser's country, or nothing.
    static func country(_ value: String?) -> String? {
        guard let value, value.count == 2, value.unicodeScalars.allSatisfy({ ("A"..."Z").contains($0) }),
              value != "XX", value != "T1"
        else { return nil }
        return value
    }

    /// "Safari on iPhone": what the person can recognise on the Mac's
    /// screen, from the browser's own description of itself.
    static func deviceName(_ userAgent: String) -> String {
        let agent = userAgent.prefix(512)
        func has(_ word: String) -> Bool { agent.range(of: word, options: .caseInsensitive) != nil }
        let system: String? =
            has("iPhone") ? "iPhone"
            : has("iPad") ? "iPad"
            : has("Android") ? "Android"
            : has("CrOS") ? "ChromeOS"
            : has("Windows") ? "Windows"
            : has("Macintosh") || has("Mac OS X") ? "Mac"
            : has("Linux") ? "Linux"
            : nil
        let browser: String? =
            has("Edg/") || has("EdgA/") || has("EdgiOS/") ? "Edge"
            : has("SamsungBrowser") ? "Samsung Internet"
            : has("OPR/") || has("OPiOS") ? "Opera"
            : has("Firefox/") || has("FxiOS") ? "Firefox"
            : has("Chrome/") || has("CriOS") ? "Chrome"
            : has("Safari/") ? "Safari"
            : nil
        switch (browser, system) {
        case let (browser?, system?): return "\(browser) on \(system)"
        case let (browser?, nil): return browser
        case let (nil, system?): return "A browser on \(system)"
        default: return "A browser"
        }
    }

    // MARK: What the gateway asks

    /// The remote entrance's questions, over the socket shared into the
    /// gateway's container (remote_entrance.lua):
    ///
    ///   POST /check        { token }                  { ok, device? }
    ///   POST /pair/start   { agent, from? }           { id, code, secret } | { error }
    ///   POST /pair/status  { secret }                 { state, code?, token? }
    func gatewayHandler() -> SocketHTTPServer.Handler {
        { [weak self] method, path, body in
            guard let self else { return Self.reply(503, ["error": "stopping"]) }
            guard method == "POST", let request = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
                return Self.reply(400, ["error": "bad request"])
            }
            switch path {
            case "/check":
                guard self.isOn else { return Self.reply(200, ["ok": false, "why": "off"]) }
                guard let token = request["token"] as? String, let device = self.device(for: token) else {
                    return Self.reply(200, ["ok": false, "why": "unknown"])
                }
                return Self.reply(200, ["ok": true, "device": device.id])
            case "/pair/start":
                let agent = request["agent"] as? String ?? ""
                switch self.startPairing(userAgent: agent, from: request["from"] as? String) {
                case let .started(id, code, secret): return Self.reply(200, ["id": id, "code": code, "secret": secret])
                case .busy: return Self.reply(200, ["error": "busy"])
                case .limit: return Self.reply(200, ["error": "limit"])
                case .off: return Self.reply(200, ["error": "off"])
                }
            case "/pair/status":
                guard let secret = request["secret"] as? String, secret.count == 64 else {
                    return Self.reply(200, ["state": "gone"])
                }
                switch self.pairingState(secret: secret) {
                case .waiting(let code): return Self.reply(200, ["state": "waiting", "code": code])
                case .allowed(let token): return Self.reply(200, ["state": "allowed", "token": token])
                case .refused: return Self.reply(200, ["state": "refused"])
                case .gone: return Self.reply(200, ["state": "gone"])
                }
            default:
                return Self.reply(404, ["error": "not found"])
            }
        }
    }

    // MARK: Small things

    static func reply(_ status: Int, _ value: [String: Any]) -> (status: Int, body: Data) {
        (status, (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8))
    }

    static func json(_ value: [String: Any]) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])) ?? Data("{}".utf8), as: UTF8.self)
    }

    /// Compare without stopping at the first difference.
    static func same(_ a: String, _ b: String) -> Bool {
        let x = Array(a.utf8), y = Array(b.utf8)
        guard x.count == y.count else { return false }
        var difference: UInt8 = 0
        for index in 0..<x.count { difference |= x[index] ^ y[index] }
        return difference == 0
    }

    /// A line the Mac app wrote to this process's input:
    /// `REMOTE {"answer":{"id":"…","allow":true}}`.
    func heard(_ line: String) {
        guard line.hasPrefix("REMOTE "),
              let object = try? JSONSerialization.jsonObject(with: Data(line.dropFirst("REMOTE ".count).utf8)) as? [String: Any],
              let answer = object["answer"] as? [String: Any], let id = answer["id"] as? String
        else { return }
        self.answer(id: id, allow: answer["allow"] as? Bool == true)
    }

    /// Reads what the Mac app writes to this process's input, one line at a
    /// time, for as long as it is open. A terminal works too: paste the line.
    func listen(to input: FileHandle = .standardInput) {
        Thread.detachNewThread { [weak self] in
            var pending = Data()
            while true {
                let chunk = input.availableData
                if chunk.isEmpty { return }
                pending.append(chunk)
                while let end = pending.firstIndex(of: 0x0A) {
                    let line = String(decoding: pending[pending.startIndex..<end], as: UTF8.self)
                    pending.removeSubrange(pending.startIndex...end)
                    self?.heard(line.trimmingCharacters(in: .whitespacesAndNewlines))
                }
                if pending.count > 64 * 1024 { pending.removeAll() }
            }
        }
    }
}
