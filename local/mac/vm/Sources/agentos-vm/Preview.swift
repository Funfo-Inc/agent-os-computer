import Foundation

/// The programs agents run on a port (a dev server), reachable on this Mac.
///
/// An agent's program listens inside the VM, usually on the loopback address,
/// so nothing on the Mac reaches it. The agent computer lists those programs
/// and carries a connection to one when asked
/// (apps/mastra-runtime/src/preview-ports.ts). This looks at the list every
/// two seconds and, for each port on it, listens on the same port of this Mac
/// (127.0.0.1 only) and carries what arrives there. So `localhost:5173` in a
/// browser on the Mac is the agent's server, with its own address, its
/// cookies and its hot-reload socket: nothing is rewritten on the way.
///
/// A port something on the Mac already holds gets the next free one, up to
/// twenty above, and the list says which. A port is given up when its program
/// stops listening: by itself, or because the person pressed Stop on it in the
/// web app's list, which the web app asks of the agent computer itself.
actor PreviewPorts {
    private struct Program: Decodable {
        var port: Int
        var name: String
        var command: String
        var cwd: String?
        var agentSlug: String?
        /// When it started, in milliseconds since 1970 (an agent computer from before 0.351.0 does not say).
        var startedAt: Double?
    }

    private struct Answer: Decodable {
        var ports: [Program]
    }

    private struct Carried {
        var forward: PortForward
        var macPort: Int
    }

    /// One program as the web app is told of it.
    struct Listed: Encodable, Sendable {
        var port: Int
        /// The port it answers on here: absent when every port near its own is taken.
        var macPort: Int?
        var name: String
        var command: String
        var cwd: String?
        var agentSlug: String?
        /// A server on this Mac itself, from a folder picked for `agentSlug`
        /// (MacServers.swift), which that agent's browser opens at `port`.
        var onMac: Bool?
        /// When it started, in milliseconds since 1970: the list says how long it has been running.
        var startedAt: Int64?
        /// The chat whose coding run started it (`MacServers.codingChatMark`), for the web app's chat list.
        var threadId: String? = nil
        /// For a server on this Mac: the memory it holds, in bytes (`MacServers.footprint`).
        var memoryBytes: Int64? = nil
        /// For a server on this Mac a coding run started: when it stops if
        /// nothing uses it first, in milliseconds since 1970 (`MacServers.lookForUnused`).
        /// The agent computer's own programs say theirs to the web app themselves.
        var idleStopAt: Int64? = nil
    }

    /// The VM's address, and the agent computer's port there.
    private let address: String
    private let port: Int
    private let secret: String
    private var programs: [Program] = []
    private var carried: [Int: Carried] = [:]

    /// How far above a port that is taken to look for a free one.
    private static let reach = 20

    init(address: String, port: Int, secret: String) {
        self.address = address
        self.port = port
        self.secret = secret
    }

    func run() async {
        while !Task.isCancelled {
            await look()
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }

    func stop() {
        carried.values.forEach { $0.forward.stop() }
        carried = [:]
        programs = []
    }

    /// For the web app, as JSON: each program, and the port it answers on
    /// here; then `adding`, the servers on this Mac agents' browsers reach.
    func list(adding onMac: [Listed] = []) -> Data {
        let listed = programs.map { program in
            Listed(
                port: program.port, macPort: carried[program.port]?.macPort, name: program.name,
                command: program.command, cwd: program.cwd, agentSlug: program.agentSlug,
                startedAt: program.startedAt.map { Int64($0) })
        }
        return (try? JSONEncoder().encode(["ports": listed + onMac])) ?? Data(#"{"ports":[]}"#.utf8)
    }

    private func look() async {
        guard let url = URL(string: "http://\(address):\(port)/preview/ports") else { return }
        var request = URLRequest(url: url, timeoutInterval: 5)
        request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
            let status = (response as? HTTPURLResponse)?.statusCode
        else { return }  // Not answering (it is restarting): leave things as they are.
        if status == 404 {
            // An agent computer from before this existed: nothing to carry.
            stop()
            return
        }
        guard status == 200, let answer = try? JSONDecoder().decode(Answer.self, from: data) else { return }

        let wanted = Set(answer.ports.map(\.port))
        for (port, entry) in carried where !wanted.contains(port) {
            entry.forward.stop()
            carried[port] = nil
        }
        for program in answer.ports where carried[program.port] == nil {
            carried[program.port] = open(program.port, besides: wanted)
        }
        programs = answer.ports
    }

    /// Listens on this Mac for one program: on its own port, or the next free
    /// one. Not on another listed program's port, which that program should
    /// get. Nil when all of them are taken; the next look tries again.
    private func open(_ port: Int, besides others: Set<Int>) -> Carried? {
        let through = PortForward.Tunnel(target: "127.0.0.1:\(port)", secret: secret)
        for macPort in port...min(port + Self.reach, 65_535) where macPort == port || !others.contains(macPort) {
            guard let forward = try? PortForward(port: macPort, to: address, port: self.port, through: through)
            else { continue }
            forward.start()
            return Carried(forward: forward, macPort: macPort)
        }
        return nil
    }
}
