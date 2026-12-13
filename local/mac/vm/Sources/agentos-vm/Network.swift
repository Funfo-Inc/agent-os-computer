import Foundation
import Network

/// Carries one port on this Mac (127.0.0.1) to the same port in the VM.
///
/// The app is built for the addresses 127.0.0.1:3110 (the web app) and
/// 127.0.0.1:55331 (sign-in and data), in the browser and inside the VM alike.
/// The VM has an address of its own on a private network, so the Mac side of
/// those two addresses is carried across here.
final class PortForward: @unchecked Sendable {
    /// A port the VM's address does not answer on: a program an agent runs
    /// on the loopback address inside it. The agent computer carries a
    /// connection there when asked with an HTTP `CONNECT` and its secret
    /// (apps/mastra-runtime/src/preview-ports.ts), so each connection starts
    /// by asking.
    struct Tunnel: Sendable {
        /// `127.0.0.1:<port>`, as the agent computer sees it.
        var target: String
        var secret: String
    }

    private let listener: NWListener
    private let target: NWEndpoint
    private let tunnel: Tunnel?
    private let queue = DispatchQueue(label: "agent-os.forward")

    /// Throws when the port is already in use on this Mac. It must: sharing a
    /// port with another listener would take that program's connections.
    init(port: Int, to host: String, port targetPort: Int? = nil, through tunnel: Tunnel? = nil) throws {
        self.tunnel = tunnel
        guard Self.isFree(port) else { throw VMError("port \(port) is in use") }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: UInt16(port))!)
        // Connections the last run served linger in TIME_WAIT for up to a
        // minute after it stops; they hold no listener and must not keep this
        // one from starting (Quit, then open again at once).
        parameters.allowLocalEndpointReuse = true
        listener = try NWListener(using: parameters)
        target = .hostPort(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: UInt16(targetPort ?? port))!)
    }

    /// Whether nothing listens on 127.0.0.1:port. Two checks, because address
    /// reuse alone would also step over a program listening on every address
    /// (0.0.0.0): nothing may answer a connection there, and a socket must be
    /// able to bind it. The bind allows reuse, so connections a stopped run
    /// left in TIME_WAIT do not count as the port being in use; a socket that
    /// is listening on it still does.
    static func isFree(_ port: Int) -> Bool {
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = in_port_t(UInt16(port).bigEndian)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let length = socklen_t(MemoryLayout<sockaddr_in>.size)

        let probe = socket(AF_INET, SOCK_STREAM, 0)
        guard probe >= 0 else { return false }
        let answered = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(probe, $0, length) }
        }
        close(probe)
        if answered == 0 { return false }

        let descriptor = socket(AF_INET, SOCK_STREAM, 0)
        guard descriptor >= 0 else { return false }
        defer { close(descriptor) }
        var reuse: Int32 = 1
        setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(descriptor, $0, length) }
        }
        return bound == 0
    }

    func start() {
        listener.newConnectionHandler = { [target, tunnel, queue] inbound in
            ForwardedConnection(
                inbound: inbound, outbound: NWConnection(to: target, using: .tcp), tunnel: tunnel, queue: queue
            ).start()
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }
}

/// One connection from this Mac and its other half in the VM. Every callback
/// runs on the forward's queue, one at a time.
///
/// Both halves are cancelled when the exchange is over, because a connection
/// that has only finished keeps its socket for as long as the process lives.
/// Until 2026-11-27 only a failed exchange was cancelled, so every ordinary
/// one left two sockets behind. An app that had run for a day held 8,000 of
/// them, the most a process may have open: from then on it could open no
/// connection at all, its addresses stopped answering, and its timed jobs
/// failed, until enough of them happened to be released.
///
/// The Mac's side is usually a connection a listener here accepted. For a
/// server on this Mac that an agent's browser asked for (MacServers.swift) it
/// is one this side opened and saw ready, started already on `queue`.
final class ForwardedConnection: @unchecked Sendable {
    private let inbound: NWConnection
    private let outbound: NWConnection
    private let tunnel: PortForward.Tunnel?
    private let queue: DispatchQueue
    private let inboundStarted: Bool
    /// Directions that have carried their last byte.
    private var finished = 0
    private var closed = false

    init(
        inbound: NWConnection, outbound: NWConnection, tunnel: PortForward.Tunnel?, queue: DispatchQueue,
        inboundStarted: Bool = false
    ) {
        self.inbound = inbound
        self.outbound = outbound
        self.tunnel = tunnel
        self.queue = queue
        self.inboundStarted = inboundStarted
    }

    func start() {
        outbound.stateUpdateHandler = { [self] state in
            switch state {
            // Nothing answers in the VM (it is stopping, or the port is not
            // open yet). Left alone the connection would wait and try again
            // for ever; the caller gets its answer now and tries again itself.
            case .failed, .waiting: close()
            default: break
            }
        }
        inbound.stateUpdateHandler = { [self] state in
            if case .failed = state { close() }
        }
        if !inboundStarted { inbound.start(queue: queue) }
        outbound.start(queue: queue)
        if let tunnel { ask(tunnel) } else { carryBoth() }
    }

    private func carryBoth() {
        carry(from: inbound, to: outbound)
        carry(from: outbound, to: inbound)
    }

    /// Asks the agent computer for the program behind the tunnel. Nothing is
    /// carried until it says yes; what the Mac's side sends meanwhile waits.
    private func ask(_ tunnel: PortForward.Tunnel) {
        let request = "CONNECT \(tunnel.target) HTTP/1.1\r\nHost: \(tunnel.target)\r\nAuthorization: Bearer \(tunnel.secret)\r\n\r\n"
        outbound.send(content: Data(request.utf8), completion: .contentProcessed { [self] error in
            if error != nil { close() } else { readAnswer(Data()) }
        })
    }

    private func readAnswer(_ soFar: Data) {
        outbound.receive(minimumIncompleteLength: 1, maximumLength: 8 * 1024) { [self] data, _, complete, error in
            var answer = soFar
            if let data { answer.append(data) }
            guard let end = answer.range(of: Data("\r\n\r\n".utf8)) else {
                // No answer of that size is one of ours.
                if complete || error != nil || answer.count > 16 * 1024 { close() } else { readAnswer(answer) }
                return
            }
            // Anything but yes: the program is gone, or this is not a port an
            // agent's program holds. The Mac's side sees the connection end.
            guard String(decoding: answer[answer.startIndex..<end.lowerBound], as: UTF8.self).hasPrefix("HTTP/1.1 200")
            else {
                close()
                return
            }
            let early = Data(answer[end.upperBound...])
            if early.isEmpty {
                carryBoth()
            } else {
                inbound.send(content: early, completion: .contentProcessed { [self] failed in
                    if failed != nil { close() } else { carryBoth() }
                })
            }
        }
    }

    private func carry(from source: NWConnection, to destination: NWConnection) {
        source.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [self] data, _, complete, error in
            let last = complete || error != nil
            if let data, !data.isEmpty {
                destination.send(content: data, completion: .contentProcessed { [self] sendError in
                    if sendError != nil {
                        close()
                    } else if last {
                        finish(toward: destination, failed: error != nil)
                    } else {
                        carry(from: source, to: destination)
                    }
                })
            } else if last {
                finish(toward: destination, failed: error != nil)
            } else {
                carry(from: source, to: destination)
            }
        }
    }

    /// One side has sent its last byte. The other side is told, so it can end
    /// the exchange its own way, and both are closed once it has.
    private func finish(toward destination: NWConnection, failed: Bool) {
        if failed {
            close()
            return
        }
        destination.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [self] _ in
            finished += 1
            if finished == 2 {
                close()
            } else {
                // The other side should end within a moment of being told. One
                // that never does must not keep both sockets for ever.
                queue.asyncAfter(deadline: .now() + 30) { [self] in close() }
            }
        })
    }

    private func close() {
        guard !closed else { return }
        closed = true
        // These hold this object; without them nothing keeps it once the
        // last callback has run.
        inbound.stateUpdateHandler = nil
        outbound.stateUpdateHandler = nil
        inbound.cancel()
        outbound.cancel()
    }
}

/// A very small HTTP service on a socket file, for the bridge. One request per
/// connection, JSON in and out, and every request must carry the bridge's
/// secret.
///
/// A socket file rather than a network address: Apple's framework shares the
/// file into one container, so only that container can reach it. (A listener
/// on the VM network's address was the first try. macOS accepted connections
/// to it and never handed them over.)
final class SocketHTTPServer: @unchecked Sendable {
    typealias Handler = @Sendable (_ method: String, _ path: String, _ body: Data) async -> (status: Int, body: Data)

    let path: String
    private let secret: String
    private let handler: Handler
    private var descriptor: Int32 = -1
    private static let maxBody = 32 * 1024 * 1024

    init(path: String, secret: String, handler: @escaping Handler) throws {
        self.path = path
        self.secret = secret
        self.handler = handler

        unlink(path)
        descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
        guard descriptor >= 0 else { throw VMError("could not make the bridge's socket") }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        let capacity = MemoryLayout.size(ofValue: address.sun_path)
        guard bytes.count < capacity else { throw VMError("the bridge's socket path is too long: \(path)") }
        withUnsafeMutableBytes(of: &address.sun_path) { buffer in
            for (index, byte) in bytes.enumerated() { buffer[index] = byte }
        }
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard bound == 0, chmod(path, 0o600) == 0, listen(descriptor, 64) == 0 else {
            close(descriptor)
            throw VMError("could not listen on \(path)")
        }
    }

    func start() {
        let listening = descriptor
        Thread.detachNewThread { [weak self] in
            while true {
                let connection = accept(listening, nil, nil)
                if connection < 0 {
                    if errno == EINTR { continue }
                    return  // closed by stop()
                }
                guard let self else {
                    close(connection)
                    return
                }
                Thread.detachNewThread { self.serve(connection) }
            }
        }
    }

    func stop() {
        if descriptor >= 0 { close(descriptor) }
        descriptor = -1
        unlink(path)
    }

    private func serve(_ connection: Int32) {
        defer { close(connection) }
        var noSignal: Int32 = 1
        setsockopt(connection, SOL_SOCKET, SO_NOSIGPIPE, &noSignal, socklen_t(MemoryLayout<Int32>.size))

        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 64 * 1024)
        func readMore() -> Bool {
            let count = read(connection, &chunk, chunk.count)
            guard count > 0 else { return false }
            buffer.append(chunk, count: count)
            return true
        }
        let separator = Data("\r\n\r\n".utf8)
        var headerEnd = buffer.range(of: separator)
        while headerEnd == nil {
            guard buffer.count < 64 * 1024, readMore() else { return }
            headerEnd = buffer.range(of: separator)
        }
        guard let headerEnd else { return }
        let lines = String(decoding: buffer[buffer.startIndex..<headerEnd.lowerBound], as: UTF8.self)
            .components(separatedBy: "\r\n")
        let request = lines.first?.split(separator: " ").map(String.init) ?? []
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let length = Int(headers["content-length"] ?? "0") ?? 0
        guard request.count >= 2, length >= 0, length <= Self.maxBody else {
            respond(connection, status: 400, body: Data(#"{"error":"bad request"}"#.utf8))
            return
        }
        var body = Data(buffer[headerEnd.upperBound...])
        while body.count < length {
            let before = buffer.count
            guard readMore() else { return }
            body.append(buffer[(buffer.startIndex + before)...])
        }
        guard Self.same(headers["authorization"] ?? "", "Bearer \(secret)") else {
            respond(connection, status: 401, body: Data(#"{"error":"unauthorized"}"#.utf8))
            return
        }
        // This is a plain thread, so waiting on the handler here blocks nothing else.
        let done = DispatchSemaphore(value: 0)
        let answer = AnswerBox()
        let payload = Data(body.prefix(length))
        let handler = self.handler
        Task {
            answer.value = await handler(request[0], request[1], payload)
            done.signal()
        }
        done.wait()
        respond(connection, status: answer.value.status, body: answer.value.body)
    }

    private func respond(_ connection: Int32, status: Int, body: Data) {
        var message = Data("HTTP/1.1 \(status) \(status == 200 ? "OK" : "Error")\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
        message.append(body)
        message.withUnsafeBytes { raw in
            var sent = 0
            while sent < raw.count {
                let count = write(connection, raw.baseAddress! + sent, raw.count - sent)
                if count <= 0 { return }
                sent += count
            }
        }
    }

    /// Compare without stopping at the first difference.
    private static func same(_ a: String, _ b: String) -> Bool {
        let x = Array(a.utf8), y = Array(b.utf8)
        guard x.count == y.count else { return false }
        var difference: UInt8 = 0
        for index in 0..<x.count { difference |= x[index] ^ y[index] }
        return difference == 0
    }
}

private final class AnswerBox: @unchecked Sendable {
    var value: (status: Int, body: Data) = (500, Data("{}".utf8))
}

/// One request to a `SocketHTTPServer` from this Mac (`agentos-vm exec`).
enum SocketHTTPClient {
    static func post(socket path: String, path route: String, secret: String, body: Data) throws -> Data {
        let descriptor = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard descriptor >= 0 else { throw VMError("could not make a socket") }
        defer { close(descriptor) }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else { throw VMError("socket path too long: \(path)") }
        withUnsafeMutableBytes(of: &address.sun_path) { buffer in
            for (index, byte) in bytes.enumerated() { buffer[index] = byte }
        }
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard connected == 0 else { throw VMError("Agent OS is not answering on \(path)") }

        var request = Data("POST \(route) HTTP/1.1\r\nHost: bridge\r\nAuthorization: Bearer \(secret)\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
        request.append(body)
        try request.withUnsafeBytes { raw in
            var offset = 0
            while offset < raw.count {
                let sent = write(descriptor, raw.baseAddress!.advanced(by: offset), raw.count - offset)
                guard sent > 0 else { throw VMError("could not send the request") }
                offset += sent
            }
        }
        var response = Data()
        var chunk = [UInt8](repeating: 0, count: 65536)
        while true {
            let count = read(descriptor, &chunk, chunk.count)
            if count <= 0 { break }
            response.append(contentsOf: chunk[0..<count])
        }
        guard let split = response.range(of: Data("\r\n\r\n".utf8)) else { throw VMError("the bridge sent no answer") }
        return Data(response[split.upperBound...])
    }
}
