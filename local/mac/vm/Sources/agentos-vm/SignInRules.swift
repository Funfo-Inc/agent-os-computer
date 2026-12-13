import Foundation

/// What the sign-in service (GoTrue) may do in the VM, laid over the stack's
/// own settings (`Resources/stack.json`, which is the Supabase CLI's for a
/// developer's machine) at every start.
///
/// The service listens on the VM's one network and asks for no key, so any
/// command an agent runs reaches it. The Mac's owner signs in with no email
/// (`/api/local/enter`: the web app asks the service's admin API for a
/// one-time token and spends it at once). With the CLI's settings an agent's
/// command had three ways to the same thing, all checked against the real
/// image (2026-12-11):
///
/// - **Mail.** A code for the owner's address was mailed to 127.0.0.1:1025,
///   where nothing listens, so the command could listen there itself, read
///   the code and spend it (`/otp`, `/magiclink`, `/recover`). There is no
///   mail in this edition, so there is no mail server in the settings. That
///   alone is not enough: without one the service drops the mail but still
///   keeps the code, six digits good for an hour, and its sign-in address
///   counts no wrong guesses: a command inside the pod signed in as the
///   owner by trying them all, in 19 minutes (935,000 guesses, 820 a
///   second). So mail goes through a "send email" hook that always fails:
///   the hook names a database function that does not exist and that only
///   the database's owner could make. When sending fails, the service keeps
///   no code. The admin API's tokens are not mailed, so the owner's sign-in
///   is untouched.
/// - **Signing up.** Anyone could make an account, and before the owner's
///   first sign-in, make the owner's own with a password of their choosing.
///   Sign-ups are off; the web app makes the owner through the admin API,
///   which does not ask.
/// - **Guessing.** The token the web app spends is a hash of the owner's
///   address and a code of six digits, so it can be guessed in the moment
///   between making and spending it. Codes are ten digits, the most the
///   service allows. Nobody types one here.
enum SignInRules {
    /// The stack's settings that name a mail server.
    static let removed = ["GOTRUE_SMTP_HOST", "GOTRUE_SMTP_PORT", "GOTRUE_SMTP_USER", "GOTRUE_SMTP_PASS"]

    /// A database function that is not there. Sending mail asks it, and fails.
    static let noMail = "pg-functions://postgres/agent_os_sends_no_mail/refuse"

    static let settings = [
        "GOTRUE_HOOK_SEND_EMAIL_ENABLED": "true",
        "GOTRUE_HOOK_SEND_EMAIL_URI": noMail,
        "GOTRUE_DISABLE_SIGNUP": "true",
        "GOTRUE_MAILER_OTP_LENGTH": "10",
    ]

    /// The sign-in service's settings for the VM.
    static func environment(_ stack: [String: String]) -> [String: String] {
        var environment = stack.filter { !removed.contains($0.key) }
        environment.merge(settings) { _, ours in ours }
        return environment
    }
}
