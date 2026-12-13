import Foundation

/// Run with the policy's source:
/// swiftc local/mac/vm/Sources/agentos-vm/CodingPolicy.swift \
///   local/mac/tests/CodingPolicyTests.swift -o /tmp/check-coding-policy && /tmp/check-coding-policy
@main
enum CodingPolicyTests {
    static func refused(_ run: () throws -> [String]) -> String? {
        do {
            _ = try run()
            return nil
        } catch let refusal as CodingPolicy.Refused {
            return refusal.reason
        } catch {
            return "\(error)"
        }
    }

    static func same(_ got: [String], _ want: [String], line: UInt = #line) {
        precondition(got == want, "line \(line): \(got)")
    }

    static func main() throws {
        // Claude Code: what Cody writes, with the skipped checks replaced by auto.
        same(try CodingPolicy.claude(["-p", "--dangerously-skip-permissions", "--output-format", "json"]), ["--permission-mode", "auto", "-p", "--output-format", "json"])
        same(try CodingPolicy.claude([
                "-p", "--resume", "abc", "--dangerously-skip-permissions", "--output-format", "stream-json",
                "--verbose", "--include-partial-messages", "--model=sonnet",
            ]), [
                "--permission-mode", "auto", "-p", "--resume", "abc", "--output-format", "stream-json",
                "--verbose", "--include-partial-messages", "--model=sonnet",
            ])
        // A mode the agent asks for is dropped, in both spellings.
        same(try CodingPolicy.claude(["-p", "--permission-mode", "bypassPermissions", "fix it"]), ["--permission-mode", "auto", "-p", "fix it"])
        same(try CodingPolicy.claude(["--print", "--permission-mode=bypassPermissions"]), ["--permission-mode", "auto", "--print"])
        same(try CodingPolicy.claude(["-p", "--allow-dangerously-skip-permissions"]), ["--permission-mode", "auto", "-p"])
        // After `--` everything is the prompt, and auto still comes first.
        same(try CodingPolicy.claude(["-p", "--", "--dangerously-skip-permissions"]), ["--permission-mode", "auto", "-p", "--", "--dangerously-skip-permissions"])
        // Refused: settings that could change the mode, more folders, the most recent session, no one-shot.
        for option in ["--settings", "--add-dir", "--mcp-config", "--permission-prompt-tool", "--bare", "--worktree"] {
            precondition(refused { try CodingPolicy.claude(["-p", option, "x"]) }?.contains(option) == true, option)
        }
        precondition(refused { try CodingPolicy.claude(["-p", "--continue"]) }?.contains("--resume <session_id>") == true)
        precondition(refused { try CodingPolicy.claude(["-p", "-c"]) } != nil)
        precondition(refused { try CodingPolicy.claude(["--output-format", "json"]) }?.contains("claude -p") == true)
        precondition(refused { try CodingPolicy.claude(["-p", "--model"]) }?.contains("needs a value") == true)

        // Codex: what Ada writes, with the bypass replaced by the sandbox and its review.
        same(try CodingPolicy.codex(["exec", "--dangerously-bypass-approvals-and-sandbox", "--skip-git-repo-check", "--json", "-"]), ["exec", "--approve-for-me", "--skip-git-repo-check", "--json", "-"])
        // The review is an option of `exec`, so it goes before `resume`.
        same(try CodingPolicy.codex(["exec", "resume", "0199-ab", "--dangerously-bypass-approvals-and-sandbox", "--json", "next"]), ["exec", "--approve-for-me", "resume", "0199-ab", "--json", "next"])
        // Read-only is kept; any other sandbox the agent names is not.
        same(try CodingPolicy.codex(["exec", "--sandbox", "read-only", "--skip-git-repo-check", "review this"]), ["exec", "--sandbox", "read-only", "--skip-git-repo-check", "review this"])
        same(try CodingPolicy.codex(["exec", "-s", "danger-full-access", "do it"]), ["exec", "--approve-for-me", "do it"])
        same(try CodingPolicy.codex(["exec", "--sandbox=danger-full-access", "x"]), ["exec", "--approve-for-me", "x"])
        // The folder is the person's choice, not the command's.
        same(try CodingPolicy.codex(["exec", "-C", "/etc", "x"]), ["exec", "--approve-for-me", "x"])
        same(try CodingPolicy.codex(["exec", "--cd=/etc", "x"]), ["exec", "--approve-for-me", "x"])
        // Settings: the model's, and nothing that reaches the sandbox.
        same(try CodingPolicy.codex(["exec", "-m", "gpt-6-astra", "-c", "model_reasoning_effort=high", "x"]), ["exec", "--approve-for-me", "-m", "gpt-6-astra", "-c", "model_reasoning_effort=high", "x"])
        precondition(refused { try CodingPolicy.codex(["exec", "-c", "sandbox_mode=danger-full-access", "x"]) }?.contains("sandbox_mode") == true)
        precondition(refused { try CodingPolicy.codex(["exec", "--config", "approval_policy=never", "x"]) } != nil)
        for option in ["--add-dir", "--profile", "--remote", "--enable", "--trust", "--worktree", "--ignore-rules", "-o", "-i"] {
            precondition(refused { try CodingPolicy.codex(["exec", option, "x"]) }?.contains(option) == true, option)
        }
        precondition(refused { try CodingPolicy.codex(["exec", "resume", "--last"]) }?.contains("resume <thread_id>") == true)
        precondition(refused { try CodingPolicy.codex(["app-server"]) }?.contains("codex exec") == true)
        precondition(refused { try CodingPolicy.codex([]) } != nil)

        precondition(refused { try CodingPolicy.arguments(tool: "bash", ["-c", "id"]) }?.contains("bash") == true)

        // API key on: the relay and its key, nothing that would outrank them.
        let relayKey = "agentos-claude.cody.1999999999." + String(repeating: "a", count: 43)
        let shell = [
            "PATH": "/usr/bin", "HOME": "/Users/me", "ANTHROPIC_API_KEY": "sk-ant-own",
            "ANTHROPIC_AUTH_TOKEN": "t", "CLAUDE_CODE_OAUTH_TOKEN": "o", "CLAUDE_CODE_USE_BEDROCK": "1",
        ]
        let onKey = try CodingPolicy.withClaudeApiKey(shell, key: relayKey, relay: "http://127.0.0.1:8190/claude-api")
        precondition(onKey == [
            "PATH": "/usr/bin", "HOME": "/Users/me",
            "ANTHROPIC_API_KEY": relayKey, "ANTHROPIC_BASE_URL": "http://127.0.0.1:8190/claude-api",
        ], "\(onKey)")
        for key in ["sk-ant-api03-real", relayKey + "\nX=1", relayKey + "\n", "agentos-claude.cody." + String(repeating: "a", count: 43), ""] {
            let refusal = refused { Array(try CodingPolicy.withClaudeApiKey(shell, key: key, relay: "x").keys) }
            precondition(refusal != nil, key)
        }

        // Folders: exact, canonical, per agent.
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("coding-policy-\(getpid())")
        let project = base.appendingPathComponent("project")
        try FileManager.default.createDirectory(at: project.appendingPathComponent("src"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: base) }
        let kept = CodingPolicy.canonical(project.path)
        let approved = ["cody": [kept]]
        precondition(CodingPolicy.approved(project.path, agent: "cody", in: approved) == kept)
        precondition(CodingPolicy.approved(project.path + "/", agent: "cody", in: approved) == kept)
        precondition(CodingPolicy.approved(project.path + "/src/..", agent: "cody", in: approved) == kept)
        precondition(CodingPolicy.approved(project.path + "/src", agent: "cody", in: approved) == nil)
        precondition(CodingPolicy.approved(base.path, agent: "cody", in: approved) == nil)
        precondition(CodingPolicy.approved(project.path, agent: "ada", in: approved) == nil)
        precondition(CodingPolicy.approved("project", agent: "cody", in: approved) == nil)
        // A link to an approved folder is that folder; a link out of it is not.
        let link = base.appendingPathComponent("link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: project)
        precondition(CodingPolicy.approved(link.path, agent: "cody", in: approved) == kept)

        let home = NSHomeDirectory()
        precondition(CodingPolicy.tooWide("/", home: home))
        precondition(CodingPolicy.tooWide(home, home: home))
        precondition(CodingPolicy.tooWide(home + "/", home: home))
        precondition(CodingPolicy.tooWide("/Users", home: home))
        // A whole disk, and the folders macOS keeps all of a person's files in.
        precondition(CodingPolicy.tooWide("/Volumes/Work", home: home))
        precondition(!CodingPolicy.tooWide("/Volumes/Work/site", home: home))
        for name in ["Documents", "Desktop", "Downloads", "Library"] {
            precondition(CodingPolicy.tooWide("\(home)/\(name)", home: home))
            precondition(!CodingPolicy.tooWide("\(home)/\(name)/site", home: home))
        }
        precondition(!CodingPolicy.tooWide(project.path, home: home))

        let file = base.appendingPathComponent("coding-folders.json")
        try Data(#"{"agents":{"cody":["/a","/b",7],"ada":"no"}}"#.utf8).write(to: file)
        precondition(CodingPolicy.readApproved(file) == ["cody": ["/a", "/b"]])
        precondition(CodingPolicy.readApproved(base.appendingPathComponent("missing.json")).isEmpty)

        try worktrees(in: base.appendingPathComponent("worktrees"))

        print("coding policy: ok")
    }

    /// A picked folder's git worktrees count as the folder; a line written in
    /// one place, a folder around the project or the home folder never do.
    static func worktrees(in base: URL) throws {
        let files = FileManager.default
        try files.createDirectory(at: base, withIntermediateDirectories: true)
        let repo = base.appendingPathComponent("repo")
        let path = { (url: URL) in CodingPolicy.canonical(url.path) }
        func write(_ text: String, _ url: URL) throws {
            try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url)
        }
        func git(_ arguments: [String]) -> Bool {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
            process.arguments = ["-C", repo.path, "-c", "user.email=t@t", "-c", "user.name=t"] + arguments
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            guard (try? process.run()) != nil else { return false }
            process.waitUntilExit()
            return process.terminationStatus == 0
        }
        let home = path(base.appendingPathComponent("home"))
        try files.createDirectory(atPath: home, withIntermediateDirectories: true)

        // Not a repository, or nothing beside it yet: the folder alone.
        try files.createDirectory(at: repo, withIntermediateDirectories: true)
        precondition(CodingPolicy.worktrees(of: repo.path, home: home).isEmpty)

        let entries = repo.appendingPathComponent(".git/worktrees")
        var want: [String] = []
        if git(["init", "-q"]), git(["commit", "-q", "--allow-empty", "-m", "first"]),
           git(["worktree", "add", "-q", "../repo-feature", "-b", "feature"]) {
            // What a coding tool makes when the repository says to work in a worktree.
            want.append(path(base.appendingPathComponent("repo-feature")))
            precondition(CodingPolicy.worktrees(of: repo.path, home: home) == want, "\(CodingPolicy.worktrees(of: repo.path, home: home))")
            // The worktree is not a picked folder, so it has none of its own.
            precondition(CodingPolicy.worktrees(of: want[0], home: home).isEmpty)
        } else {
            print("coding policy: no git here, the real worktree is skipped")
            try write("ref: refs/heads/main\n", repo.appendingPathComponent(".git/HEAD"))
        }

        // Paths kept relative (git 2.48's `worktree.useRelativePaths`).
        try write("../../../../repo-relative/.git\n", entries.appendingPathComponent("relative/gitdir"))
        try write("gitdir: ../repo/.git/worktrees/relative\n", base.appendingPathComponent("repo-relative/.git"))
        want.append(path(base.appendingPathComponent("repo-relative")))

        // Named from the repository's side only: the other folder never said so.
        try write(base.appendingPathComponent("elsewhere/.git").path, entries.appendingPathComponent("one-way/gitdir"))
        try files.createDirectory(at: base.appendingPathComponent("elsewhere"), withIntermediateDirectories: true)
        // It points back at another entry than the one that names it.
        try write(base.appendingPathComponent("crossed/.git").path, entries.appendingPathComponent("crossed/gitdir"))
        try write("gitdir: \(repo.path)/.git/worktrees/relative\n", base.appendingPathComponent("crossed/.git"))
        // The person's home, and the folder that holds the project, both ways round.
        try write(home + "/.git", entries.appendingPathComponent("home/gitdir"))
        try write("gitdir: \(repo.path)/.git/worktrees/home\n", URL(fileURLWithPath: home + "/.git"))
        try write(base.path + "/.git", entries.appendingPathComponent("around/gitdir"))
        try write("gitdir: \(repo.path)/.git/worktrees/around\n", base.appendingPathComponent(".git"))
        // A worktree whose folder was deleted leaves its entry behind.
        try write(base.appendingPathComponent("deleted/.git").path, entries.appendingPathComponent("deleted/gitdir"))

        let found = CodingPolicy.worktrees(of: repo.path, home: home)
        precondition(Set(found) == Set(want), "\(found)")
        precondition(CodingPolicy.withWorktrees([repo.path], home: home).first == repo.path)
        precondition(Set(CodingPolicy.withWorktrees([repo.path], home: home).dropFirst()) == Set(want))
        precondition(CodingPolicy.withWorktrees([], home: home).isEmpty)

        // The checkout a folder belongs to: itself, or the one it is a
        // worktree of when git links the two both ways (a relative pointer too).
        precondition(CodingPolicy.repository(of: repo.path, home: home) == path(repo))
        for worktree in want {
            precondition(CodingPolicy.repository(of: worktree, home: home) == path(repo), worktree)
        }
        // A folder that only says so, the home folder, and one git knows nothing of: each is its own.
        for alone in ["crossed", "elsewhere", "nothing-here"] {
            let folder = base.appendingPathComponent(alone)
            precondition(CodingPolicy.repository(of: folder.path, home: home) == path(folder), alone)
        }
        precondition(CodingPolicy.repository(of: home, home: home) == home)

        // Each worktree with git's entry for it, and when git made that entry:
        // what tells a worktree from another made later at the same place.
        let linked = CodingPolicy.linked(of: repo.path, home: home)
        precondition(linked.map(\.worktree) == CodingPolicy.worktrees(of: repo.path, home: home))
        var times: Set<String> = []
        for one in linked {
            precondition(one.entry.hasPrefix(path(repo) + "/.git/worktrees/"), one.entry)
            guard let made = CodingPolicy.made(one.entry) else { preconditionFailure("no time for \(one.entry)") }
            // Seconds and nanoseconds, and the same each time it is read.
            precondition(made.split(separator: ".").map(\.count) == [10, 9] && made.allSatisfy { $0.isNumber || $0 == "." }, made)
            precondition(CodingPolicy.made(one.entry) == made)
            times.insert(made)
        }
        precondition(times.count == linked.count && !linked.isEmpty, "\(times)")
        // A file, a link to a folder, and nothing at all are no entry.
        precondition(CodingPolicy.made(path(repo) + "/.git/HEAD") == nil)
        let link = base.appendingPathComponent("entry-link")
        try FileManager.default.createSymbolicLink(atPath: link.path, withDestinationPath: linked[0].entry)
        precondition(CodingPolicy.made(link.path) == nil)
        precondition(CodingPolicy.made(path(repo) + "/.git/worktrees/nothing-here") == nil)
    }
}
