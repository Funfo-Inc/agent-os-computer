import Foundation

/// Starting the data stack in order: the database first, then the three
/// services that need it, then the gateway in front of them.
enum DataStack {
    static func start(on machine: Machine, secrets: Secrets) async throws {
        try await machine.start("db")
        try await wait("the database", attempts: 90) {
            let ready = try await machine.run("db", ["pg_isready", "-U", "postgres", "-h", "127.0.0.1", "-p", "\(Ports.database)"])
            return ready.code == 0
        }
        // The image's first-start scripts restart Postgres once. Wait until the
        // roles the services sign in with exist and accept this machine's password.
        try await wait("the database's roles", attempts: 90) {
            let check = try await machine.run(
                "db",
                ["psql", "-h", "127.0.0.1", "-U", "supabase_auth_admin", "-d", "postgres", "-Atc", "select 1"],
                environment: ["PGPASSWORD=\(secrets.dbPassword)"]
            )
            return check.code == 0
        }

        for service in ["auth", "rest", "storage"] {
            try await machine.start(service)
        }
        try await machine.start("gateway")

        let base = "http://\(machine.address):\(Ports.dataAPI)"
        try await wait("sign-in", attempts: 60) { await status("\(base)/auth/v1/health", key: secrets.anonKey) == 200 }
        try await wait("the data API", attempts: 60) { await status("\(base)/rest/v1/", key: secrets.serviceKey) == 200 }
        try await wait("file storage", attempts: 60) { await status("\(base)/storage/v1/status", key: secrets.anonKey) == 200 }
    }

    /// Try once a second until it holds.
    static func wait(_ what: String, attempts: Int, _ check: () async throws -> Bool) async throws {
        for _ in 0..<attempts {
            if (try? await check()) == true { return }
            try await Task.sleep(nanoseconds: 1_000_000_000)
        }
        throw VMError("\(what) did not come up")
    }

    static func status(_ address: String, key: String) async -> Int {
        guard let url = URL(string: address) else { return 0 }
        var request = URLRequest(url: url, timeoutInterval: 3)
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return 0 }
        return (response as? HTTPURLResponse)?.statusCode ?? 0
    }
}

/// Starting the app itself, once the data stack answers: the web app first (it
/// brings the database up to its version as it starts), then the agent computer.
enum AppStack {
    static func start(on machine: Machine, secrets: Secrets) async throws {
        let data = "http://\(machine.address):\(Ports.dataAPI)"
        let web = "http://\(machine.address):\(Ports.web)"

        // The one private bucket for every file. Already there after the first start.
        _ = await post("\(data)/storage/v1/bucket", key: secrets.serviceKey,
            body: #"{"id":"\#(Stack.bucket)","name":"\#(Stack.bucket)","public":false}"#)

        try await machine.start(Stack.web)
        // Asked at the web app's own port: the front door in front of it
        // answers at once (502 until the web app is up), which says nothing.
        try await waitForStart("the web app", container: Stack.web, on: machine, attempts: 240) {
            await DataStack.status("http://\(machine.address):\(Ports.webApp)/api/health", key: "") != 0
        }

        try await machine.start(Stack.computer)
        try await waitForStart("the agent computer", container: Stack.computer, on: machine, attempts: 180) {
            await DataStack.status("http://\(machine.address):\(Ports.agentComputer)/health", key: "") == 200
        }

        // The web app writes down which version of the agent computer is running.
        _ = await post("\(web)/api/local/sync", key: secrets.cronSecret, body: "{}")
    }

    /// Try until it holds, about once a second, and stop at once when the
    /// container has ended: one that stopped while starting (a migration that
    /// failed, a build that cannot run) will never answer. An update that does
    /// not start is taken back when this throws, so the minutes it would
    /// otherwise wait are minutes the person looks at "Updating".
    static func waitForStart(
        _ what: String, container: String, on machine: Machine, attempts: Int, _ check: () async -> Bool
    ) async throws {
        for _ in 0..<attempts {
            if await check() { return }
            let asked = Date()
            if let code = await machine.ended(container, within: 1) {
                throw VMError("\(what) stopped while it was starting (exit \(code)). What it said is in logs/\(container).log.")
            }
            // The wait above is the pause between tries. If it came back early
            // without an answer, pause the rest of the second.
            let rest = 1 - Date().timeIntervalSince(asked)
            if rest > 0.05 { try await Task.sleep(for: .seconds(rest)) }
        }
        throw VMError("\(what) did not come up")
    }

    static func post(_ address: String, key: String, body: String) async -> Int {
        guard let url = URL(string: address) else { return 0 }
        var request = URLRequest(url: url, timeoutInterval: 60)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        request.httpBody = Data(body.utf8)
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return 0 }
        return (response as? HTTPURLResponse)?.statusCode ?? 0
    }
}
