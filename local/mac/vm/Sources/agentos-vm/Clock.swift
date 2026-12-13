import Foundation

/// The local edition's clock. In the cloud the web host fires the timed jobs;
/// here this does, once a minute, for the jobs that matter on one machine.
/// The same schedule as `local/clock.sh`, which does it for the Docker edition:
/// change both together.
enum Clock {
    static func run(web: String, secret: String) async {
        var minute = 0
        while !Task.isCancelled {
            // Every minute: replies owed in groups and discussions, and tasks that are due.
            await fire("\(web)/api/internal/cron/group-turns", secret)
            await fire("\(web)/api/internal/cron/tasks-run-due", secret)
            // Every 5 minutes: runs that stopped without finishing, and deletions in progress.
            if minute % 5 == 2 { await fire("\(web)/api/internal/cron/stale-run-sweep", secret) }
            if minute % 5 == 3 { await fire("\(web)/api/internal/cron/data-deletion", secret) }
            // Every 30 minutes: files in transit. (The agent computer deletes
            // its own run logs after 5 days, since 0.287.0.)
            if minute % 30 == 5 { await fire("\(web)/api/internal/cron/workspace-file-relay-sweep", secret) }
            // Every hour: updates to pre-built agents.
            if minute % 60 == 0 { await fire("\(web)/api/internal/cron/specialist-auto-update", secret) }
            // Every 3 hours: trace days past their window move out of the live store.
            if minute % 180 == 30 { await fire("\(web)/api/internal/cron/observability-archive-sweep", secret) }
            // Every hour: keep the archives on this machine inside their size limit.
            if minute % 60 == 45 { await fire("\(web)/api/local/archive-trim", secret, method: "POST") }
            minute = (minute + 1) % 1440
            try? await Task.sleep(nanoseconds: 60_000_000_000)
        }
    }

    /// Quiet on success. A failure is one line, and the next tick retries.
    private static func fire(_ address: String, _ secret: String, method: String = "GET") async {
        guard let url = URL(string: address) else { return }
        var request = URLRequest(url: url, timeoutInterval: 300)
        request.httpMethod = method
        request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        let status = ((try? await URLSession.shared.data(for: request))?.1 as? HTTPURLResponse)?.statusCode ?? 0
        if status != 200 { say("clock: \(url.path) -> \(status)") }
    }
}
