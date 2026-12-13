import Foundation

/// Run with the source it checks, from the repository's root:
/// swiftc -parse-as-library local/mac/vm/Sources/agentos-vm/SignInRules.swift \
///   local/mac/tests/SignInRulesTests.swift -o /tmp/check-sign-in-rules && /tmp/check-sign-in-rules
///
/// With `SIGN_IN_SETTINGS_OUT=<file>` it also writes the sign-in service's
/// settings there as JSON, as the VM gives them to its container (secrets
/// still as `{{PLACEHOLDERS}}`), for trying in a container of the same image.
@main
enum SignInRulesTests {
    static var failures = 0

    static func check(_ ok: Bool, _ what: String) {
        if ok { print("ok: \(what)") } else { failures += 1; print("FAIL: \(what)") }
    }

    static func main() throws {
        let stack = URL(fileURLWithPath: "local/mac/vm/Sources/agentos-vm/Resources/stack.json")
        let file = try JSONSerialization.jsonObject(with: Data(contentsOf: stack)) as? [String: Any]
        let containers = file?["containers"] as? [[String: Any]] ?? []
        guard let auth = containers.first(where: { $0["name"] as? String == "auth" }),
              let theirs = auth["environment"] as? [String: String]
        else {
            check(false, "the stack has an `auth` container")
            exit(1)
        }
        // What the rules are there to undo is still what the stack says.
        check(theirs["GOTRUE_SMTP_HOST"] != nil, "the stack names a mail server (the Supabase CLI's)")
        check(theirs["GOTRUE_DISABLE_SIGNUP"] == "false", "the stack lets anyone sign up")

        let ours = SignInRules.environment(theirs)
        check(!ours.keys.contains { $0.hasPrefix("GOTRUE_SMTP_HOST") || $0.hasPrefix("GOTRUE_SMTP_PORT") }, "no mail server")
        check(!ours.keys.contains { $0 == "GOTRUE_SMTP_USER" || $0 == "GOTRUE_SMTP_PASS" }, "and no sign-in to one")
        check(ours["GOTRUE_HOOK_SEND_EMAIL_ENABLED"] == "true", "sending mail asks the hook")
        check(ours["GOTRUE_HOOK_SEND_EMAIL_URI"] == SignInRules.noMail, "which names the function that is not there")
        check(SignInRules.noMail.hasPrefix("pg-functions://postgres/"), "a database function: nothing to listen for")
        check(!SignInRules.noMail.contains("/public/") && !SignInRules.noMail.contains("/extensions/"),
              "in a schema nothing else makes functions in")
        check(ours["GOTRUE_DISABLE_SIGNUP"] == "true", "no sign-ups")
        check(ours["GOTRUE_MAILER_OTP_LENGTH"] == "10", "codes of ten digits")
        check(ours["GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED"] == "false", "no sign-in without an account (the stack's own)")
        check(ours["GOTRUE_EXTERNAL_PHONE_ENABLED"] == "false", "no sign-in by phone (the stack's own)")
        // Everything else is the stack's, unchanged.
        let changed = Set(SignInRules.removed).union(SignInRules.settings.keys)
        check(theirs.filter { !changed.contains($0.key) } == ours.filter { !changed.contains($0.key) },
              "every other setting is the stack's")
        check(SignInRules.environment(ours) == ours, "laid over twice, the same")

        if let out = ProcessInfo.processInfo.environment["SIGN_IN_SETTINGS_OUT"] {
            let data = try JSONSerialization.data(withJSONObject: ours, options: [.prettyPrinted, .sortedKeys])
            try data.write(to: URL(fileURLWithPath: out))
            print("wrote \(out)")
        }

        if failures > 0 { print("\(failures) failed"); exit(1) }
        print("all passed")
    }
}
