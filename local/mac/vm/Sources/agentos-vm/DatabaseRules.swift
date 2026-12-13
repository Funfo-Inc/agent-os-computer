import Foundation

/// Who may sign in to the database, written into its container at every start.
///
/// The image's own rules trust any connection from 127.0.0.1 with no password
/// (`host all all 127.0.0.1/32 trust`). In the VM every container shares one
/// network (Machine.swift), the agent computer's too, and its commands have no
/// network of their own: a command an agent runs could sign in as the
/// database's superuser and read what is stored there, the agent computer's
/// own secret included. So over the network, 127.0.0.1 included, every role
/// needs its password, which only the containers that use the database are
/// given (Stack.swift). The socket keeps the image's rules: only the
/// database's own container reaches it.
///
/// The rules live outside the data folder (`hba_file` in the image's
/// `postgresql.conf`), so writing them at each start also covers a database
/// made by an earlier version, with nothing to change in its data.
enum DatabaseRules {
    static let rulesPath = "/etc/postgresql/pg_hba.conf"
    static let settingsPath = "/etc/postgresql-custom/conf.d/agent-os.conf"

    static let rules = """
        # Who may sign in to the database. Written at each start by the Mac app
        # (local/mac/vm/Sources/agentos-vm/DatabaseRules.swift); edits here are lost.
        #
        # Every container in the VM shares one network, so a connection from
        # 127.0.0.1 can come from an agent's command: a password is needed over
        # the network, loopback included. The socket keeps the image's own rules.
        local  all  supabase_admin                scram-sha-256
        local  all  all                           peer map=supabase_map
        host   all  all             127.0.0.1/32  scram-sha-256
        host   all  all             ::1/128       scram-sha-256
        host   all  all             0.0.0.0/0     scram-sha-256
        host   all  all             ::0/0         scram-sha-256

        """

    /// pg_cron ran each job over a connection of its own, as the job's owner,
    /// to `localhost`, with no password. That worked only because 127.0.0.1
    /// was trusted. Run in the database's own background workers, a job makes
    /// no connection and signs in nowhere: every job goes on running, whoever
    /// owns it and whenever it was made. (Naming the socket in `cron.host`
    /// did not do that: a job keeps the host it was made with, so every job
    /// from before failed, and so did a new one owned by any role but
    /// `postgres`. Checked against the image on 2026-12-11.)
    static let settings = """
        # Written at each start by the Mac app (DatabaseRules.swift).
        cron.use_background_workers = on

        """

    /// The database container's start command with the rules written first.
    /// Nil when the command is not the `sh -c <script>` it is expected to be
    /// (`tools/derive-stack.py`), so a changed stack is noticed, not started
    /// with the image's rules.
    static func command(_ arguments: [String]?) -> [String]? {
        guard let arguments, arguments.count == 3, arguments[0] == "sh", arguments[1] == "-c" else { return nil }
        return ["sh", "-c", script + arguments[2]]
    }

    /// Writes both files, or stops the start: a database that came up with the
    /// image's rules would trust 127.0.0.1 again.
    static var script: String {
        "cat <<'\(end)' > \(rulesPath) && cat <<'\(end)' > \(settingsPath) || "
            + "{ echo 'agent-os: could not write the database sign-in rules' >&2; exit 1; }\n"
            + rules + end + "\n" + settings + end + "\n"
    }

    /// The word that closes each file. Neither file has a line of it.
    static let end = "AGENT_OS_DATABASE_RULES"
}
