import Foundation

/// Run with the source it checks, from the repository's root:
/// swiftc -parse-as-library local/mac/vm/Sources/agentos-vm/DatabaseRules.swift \
///   local/mac/tests/DatabaseRulesTests.swift -o /tmp/check-database-rules && /tmp/check-database-rules
///
/// With `DATABASE_SCRIPT_OUT=<file>` it also writes the database's whole start
/// script there, as the VM gets it, for trying in a container of the same image
/// (the database must refuse a wrong password on 127.0.0.1, and take the
/// services' own).
@main
enum DatabaseRulesTests {
    static var failures = 0

    static func check(_ ok: Bool, _ what: String) {
        if ok { print("ok: \(what)") } else { failures += 1; print("FAIL: \(what)") }
    }

    static func main() throws {
        let stack = URL(fileURLWithPath: "local/mac/vm/Sources/agentos-vm/Resources/stack.json")
        let file = try JSONSerialization.jsonObject(with: Data(contentsOf: stack)) as? [String: Any]
        let containers = file?["containers"] as? [[String: Any]] ?? []
        let db = containers.first { $0["name"] as? String == "db" }
        let arguments = db?["arguments"] as? [String]

        guard let command = DatabaseRules.command(arguments) else {
            check(false, "the database's start command is `sh -c <script>`")
            exit(1)
        }
        check(command.count == 3 && command[0] == "sh" && command[1] == "-c", "still `sh -c <script>`")
        check(command[2].hasPrefix(DatabaseRules.script), "the rules are written before anything else runs")
        check(command[2].hasSuffix(arguments![2]), "the stack's own script follows, unchanged")
        check(DatabaseRules.command(["postgres"]) == nil, "a different start command is refused")

        let ruleLines = DatabaseRules.rules.split(separator: "\n").filter { !$0.hasPrefix("#") }
        check(!ruleLines.contains { $0.contains("trust") }, "no rule trusts a connection")
        check(ruleLines.contains { $0.contains("127.0.0.1/32") && $0.hasSuffix("scram-sha-256") },
              "127.0.0.1 needs a password")
        check(ruleLines.contains { $0.contains("::1/128") && $0.hasSuffix("scram-sha-256") }, "::1 needs a password")
        // Scheduled jobs run inside the database and sign in nowhere. Naming
        // the socket in `cron.host` broke every job made before it was set.
        let settingLines = DatabaseRules.settings.split(separator: "\n").filter { !$0.hasPrefix("#") }
        check(settingLines == ["cron.use_background_workers = on"], "scheduled jobs run in background workers, and nothing else is set")
        for text in [DatabaseRules.rules, DatabaseRules.settings] {
            check(!text.split(separator: "\n").contains { $0 == DatabaseRules.end }, "no line closes a file early")
            check(text.hasSuffix("\n"), "each file ends its last line")
        }

        // The shell must read it as written: check the syntax with sh itself.
        let script = FileManager.default.temporaryDirectory.appendingPathComponent("database-rules-\(getpid()).sh")
        try command[2].write(to: script, atomically: true, encoding: .utf8)
        let sh = Process()
        sh.executableURL = URL(fileURLWithPath: "/bin/sh")
        sh.arguments = ["-n", script.path]
        try sh.run()
        sh.waitUntilExit()
        check(sh.terminationStatus == 0, "sh reads the script")
        try? FileManager.default.removeItem(at: script)

        if let out = ProcessInfo.processInfo.environment["DATABASE_SCRIPT_OUT"] {
            try command[2].write(toFile: out, atomically: true, encoding: .utf8)
            print("wrote \(out)")
        }

        if failures > 0 { print("\(failures) failed"); exit(1) }
        print("all passed")
    }
}
