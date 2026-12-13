import Foundation

/// Run with the source it checks:
/// swiftc -parse-as-library local/mac/vm/Sources/agentos-vm/RemoteAccess.swift \
///   local/mac/tests/RemoteAccessTests.swift -o /tmp/check-remote-access && /tmp/check-remote-access
///
/// What the rest of the VM tool gives RemoteAccess.swift, here alone.
func say(_ message: String) { FileHandle.standardError.write(Data((message + "\n").utf8)) }
func randomHex(_ bytes: Int) -> String {
    var generator = SystemRandomNumberGenerator()
    return (0..<bytes).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &generator)) }.joined()
}
enum SocketHTTPServer {
    typealias Handler = @Sendable (_ method: String, _ path: String, _ body: Data) async -> (status: Int, body: Data)
}

final class Said: @unchecked Sendable {
    private let lock = NSLock()
    private var lines: [String] = []
    func add(_ line: String) { lock.withLock { lines.append(line) } }
    var all: [String] { lock.withLock { lines } }
    /// The last question asked, as the Mac app reads it.
    var lastAsk: [String: Any]? {
        for line in all.reversed() where line.hasPrefix("REMOTE ") {
            let object = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(7).utf8)) as? [String: Any]
            if let ask = object?["ask"] as? [String: Any] { return ask }
        }
        return nil
    }
}

final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var moment = Date(timeIntervalSince1970: 2_000_000_000)
    var now: Date { lock.withLock { moment } }
    func pass(_ seconds: TimeInterval) { lock.withLock { moment += seconds } }
}

@main
enum RemoteAccessTests {
    static func check(_ condition: Bool, _ what: String, line: UInt = #line) {
        precondition(condition, "line \(line): \(what)")
    }

    static func main() async throws {
        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("remote-access-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("remote-access.json")
        let said = Said()
        let clock = Clock()
        let remote = RemoteAccess(file: file, tell: { said.add($0) }, now: { clock.now })
        let iPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

        // Off: nothing gets in, and no browser can ask.
        check(!remote.isOn, "off at first")
        check(remote.startPairing(userAgent: iPhone, from: "JP") == .off, "no pairing while off")
        check(remote.device(for: String(repeating: "a", count: 64)) == nil, "no session while off")

        // The tunnel's key is taken only with a ticket from a yes on the Mac.
        let address = "https://mac-abcdefghijkl.agent-os.computer"
        check(!remote.setTunnel(ticket: "made-up", address: address, token: "key"), "no ticket, no tunnel")
        async let asked = remote.askToTurnOn()
        try await Task.sleep(for: .milliseconds(100))
        let turnOn = said.lastAsk
        check(turnOn?["kind"] as? String == "turn-on", "the Mac asks: \(String(describing: turnOn))")
        let second = await remote.askToTurnOn()
        check(second.ticket == nil && second.why == "busy", "one question at a time")
        remote.heard("REMOTE {\"answer\":{\"id\":\"\(turnOn?["id"] as? String ?? "")\",\"allow\":true}}")
        let yes = await asked
        guard let ticket = yes.ticket else { fatalError("a yes gives a ticket") }
        check(!remote.setTunnel(ticket: ticket, address: "https://evil.example.com", token: "key"), "only a Mac address")
        check(!remote.setTunnel(ticket: ticket, address: address, token: "a key with spaces"), "a key is one word")
        let changes = Said()
        remote.changed = { changes.add("changed") }
        check(remote.setTunnel(ticket: ticket, address: address, token: "key"), "the ticket opens it")
        check(!remote.setTunnel(ticket: ticket, address: address, token: "key"), "once")
        check(remote.isOn && changes.all.count == 1, "on, and the tunnel told")

        // A no on the Mac gives nothing.
        async let refused = remote.askToTurnOn()
        try await Task.sleep(for: .milliseconds(100))
        remote.answer(id: said.lastAsk?["id"] as? String ?? "", allow: false)
        check(await refused.ticket == nil, "no ticket for a no")

        // A browser asks; the Mac shows the same code and what it is.
        guard case let .started(id, code, secret) = remote.startPairing(userAgent: iPhone, from: "JP") else {
            fatalError("a pairing starts")
        }
        let pair = said.lastAsk
        check(pair?["kind"] as? String == "pair" && pair?["id"] as? String == id, "the Mac is asked")
        check(pair?["code"] as? String == code && code.count == 7, "the same code: \(code)")
        check(pair?["device"] as? String == "Safari on iPhone", "\(String(describing: pair?["device"]))")
        check(pair?["from"] as? String == "JP", "where it asks from")
        check(remote.status().waiting, "waiting, as Settings shows")
        check(remote.startPairing(userAgent: iPhone, from: nil) == .busy, "one browser waits at a time")
        check(remote.pairingState(secret: secret) == .waiting(code: code), "waiting")
        check(remote.pairingState(secret: randomHex(32)) == .gone, "another browser's secret is nothing")

        // Allowed: the session once, and the browser listed.
        remote.heard("REMOTE {\"answer\":{\"id\":\"\(id)\",\"allow\":true}}")
        guard case let .allowed(token) = remote.pairingState(secret: secret) else { fatalError("allowed") }
        check(token.count == 64, "a session of 32 bytes")
        check(remote.pairingState(secret: secret) == .gone, "handed out once")
        guard let device = remote.device(for: token) else { fatalError("the session is good") }
        check(device.name == "Safari on iPhone", device.name)
        check(remote.device(for: String(token.dropLast()) + (token.last == "a" ? "b" : "a")) == nil, "one letter off is nothing")
        check(remote.status().devices.count == 1 && !remote.status().waiting, "listed")

        // Only the hash is kept, and the file is the Mac user's alone.
        let kept = try String(contentsOf: file, encoding: .utf8)
        check(!kept.contains(token) && kept.contains(RemoteAccess.hash(token)), "the hash, not the session")
        let mode = (try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? NSNumber)?.intValue
        check(mode == 0o600, "0600: \(String(describing: mode))")
        let again = RemoteAccess(file: file, tell: { _ in }, now: { clock.now })
        check(again.device(for: token)?.id == device.id && again.isOn, "kept across a restart")

        // What the gateway asks, as the Lua asks it.
        let gateway = remote.gatewayHandler()
        func ask(_ path: String, _ body: [String: Any]) async -> [String: Any] {
            let answer = await gateway("POST", path, try! JSONSerialization.data(withJSONObject: body))
            return (try? JSONSerialization.jsonObject(with: answer.body) as? [String: Any]) ?? [:]
        }
        check(await ask("/check", ["token": token])["ok"] as? Bool == true, "check: approved")
        check(await ask("/check", ["token": randomHex(32)])["why"] as? String == "unknown", "check: unknown")
        let status = await gateway("GET", "/check", Data())
        check(status.status == 400, "POST only")

        // Refused: the page says so, and nothing is listed.
        guard case let .started(otherId, _, otherSecret) = remote.startPairing(userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36", from: nil) else {
            fatalError("a second pairing starts once the first is answered")
        }
        remote.answer(id: otherId, allow: false)
        check(remote.pairingState(secret: otherSecret) == .refused, "refused")
        check(remote.status().devices.count == 1, "nothing listed for a no")

        // Ten asks an hour.
        var started = 2
        while case let .started(nextId, _, _) = remote.startPairing(userAgent: iPhone, from: nil) {
            remote.answer(id: nextId, allow: false)
            started += 1
        }
        check(started == RemoteAccess.asksPerHour, "\(started) asks before the limit")
        check(remote.startPairing(userAgent: iPhone, from: nil) == .limit, "the limit")
        clock.pass(3601)
        guard case let .started(lateId, _, lateSecret) = remote.startPairing(userAgent: iPhone, from: nil) else {
            fatalError("an hour later it may ask again")
        }

        // Removed on the Mac: the session is nothing.
        check(remote.removeDevice(device.id), "removed")
        check(remote.device(for: token) == nil, "a removed browser's session is nothing")
        check(!remote.removeDevice(device.id), "only once")

        // Off: everything goes, a waiting question is taken down, and a
        // session from before is nothing even when on again.
        said.add("--")
        check(remote.turnOff() == address, "off gives the address to delete")
        check(said.all.last == "REMOTE {\"settled\":\"\(lateId)\"}", "the Mac takes the question down: \(said.all.last ?? "")")
        check(remote.pairingState(secret: lateSecret) == .gone, "nothing waits while off")
        check(!remote.isOn && remote.status().devices.isEmpty, "off")
        check(remote.startPairing(userAgent: iPhone, from: nil) == .off, "no pairing")

        // Thirty days unused, and a browser must be allowed again.
        async let onAgain = remote.askToTurnOn()
        try await Task.sleep(for: .milliseconds(100))
        remote.answer(id: said.lastAsk?["id"] as? String ?? "", allow: true)
        check(remote.setTunnel(ticket: await onAgain.ticket ?? "", address: address, token: "key"), "on again")
        guard case let .started(idleId, _, idleSecret) = remote.startPairing(userAgent: iPhone, from: nil) else { fatalError("pairs") }
        remote.answer(id: idleId, allow: true)
        guard case let .allowed(idleToken) = remote.pairingState(secret: idleSecret) else { fatalError("allowed") }
        clock.pass(29 * 86400)
        check(remote.device(for: idleToken) != nil, "29 days is fine, and counts as use")
        clock.pass(29 * 86400)
        check(remote.device(for: idleToken) != nil, "used 29 days ago")
        clock.pass(31 * 86400)
        check(remote.device(for: idleToken) == nil, "31 days unused")

        // Another address is another Mac as far as a browser can tell.
        guard case let .started(moveId, _, moveSecret) = remote.startPairing(userAgent: iPhone, from: nil) else { fatalError("pairs") }
        remote.answer(id: moveId, allow: true)
        guard case .allowed = remote.pairingState(secret: moveSecret) else { fatalError("allowed") }
        async let moved = remote.askToTurnOn()
        try await Task.sleep(for: .milliseconds(100))
        remote.answer(id: said.lastAsk?["id"] as? String ?? "", allow: true)
        check(remote.setTunnel(ticket: await moved.ticket ?? "", address: "https://mac-zzzzzzzzzzzz.agent-os.computer", token: "key2"), "a new address")
        check(remote.status().devices.isEmpty, "browsers approved for the old address are not carried over")

        // Names and countries, as the Mac shows them.
        check(RemoteAccess.deviceName("Mozilla/5.0 (Linux; Android 15) AppleWebKit Chrome/140 Mobile Safari/537.36") == "Chrome on Android", "Android")
        check(RemoteAccess.deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Firefox/140.0") == "Firefox on Mac", "Firefox")
        check(RemoteAccess.deviceName("Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36 Edg/140") == "Edge on Windows", "Edge")
        check(RemoteAccess.deviceName("curl/8.7") == "A browser", "unknown")
        check(RemoteAccess.country("JP") == "JP" && RemoteAccess.country("XX") == nil && RemoteAccess.country("jp") == nil, "countries")
        check(RemoteAccess.newCode().range(of: #"^\d{3} \d{3}$"#, options: .regularExpression) != nil, "code shape")
        check(RemoteAccess.usableAddress("https://mac-abc.agent-os.computer/"), "a trailing slash is fine")
        for bad in ["http://mac-abc.agent-os.computer", "https://abc.agent-os.computer", "https://mac-abc.computer",
                    "https://mac-abc.agent-os.computer/x", "https://mac-abc.agent-os.computer:8443", "https://user@mac-abc.agent-os.computer"] {
            check(!RemoteAccess.usableAddress(bad), bad)
        }
        print("RemoteAccessTests: all passed")
    }
}
