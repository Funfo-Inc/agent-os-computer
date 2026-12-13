import Foundation

/// What a coding run on this Mac may be started with.
///
/// Claude Code Cody and Codex Ada run `claude` and `codex` inside the agent
/// computer, where they skip every permission check: nothing there is the
/// person's own. A run in a folder on this Mac works on the person's real
/// files, so the command line that arrives from the agent computer is rewritten
/// here, on the Mac's side, where nothing in the VM can change it:
///
///   - Claude Code runs on auto (`--permission-mode auto`), never with its
///     permission checks skipped.
///   - Codex runs in its workspace sandbox with its automatic review
///     (`--approve-for-me`), or read-only when the agent asked for that.
///   - Only the options a one-shot run needs are let through. An option that
///     is not on the list stops the run with a message that names it.
///   - A run is continued by its id. "The most recent one" in that folder
///     could be a session the person started themselves.
///
/// Nothing here touches a file or starts anything, so it is tested by itself
/// (local/mac/tests/CodingPolicyTests.swift).
enum CodingPolicy {
    struct Refused: Error, Equatable, CustomStringConvertible {
        let reason: String
        var description: String { reason }
    }

    static let tools = ["claude", "codex"]

    static func arguments(tool: String, _ arguments: [String]) throws -> [String] {
        switch tool {
        case "claude": return try claude(arguments)
        case "codex": return try codex(arguments)
        default: throw Refused(reason: "Only claude and codex run on the Mac, not \(tool).")
        }
    }

    // MARK: Claude Code

    private static let claudeDropped: Set<String> = ["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions"]
    private static let claudeDroppedWithValue: Set<String> = ["--permission-mode"]
    private static let claudePlain: Set<String> = ["-p", "--print", "--verbose", "--include-partial-messages", "--fork-session"]
    private static let claudeWithValue: Set<String> = [
        "--output-format", "--input-format", "--model", "--fallback-model", "--effort", "--resume", "-r",
        "--session-id", "--append-system-prompt", "--max-turns",
    ]

    static func claude(_ arguments: [String]) throws -> [String] {
        var kept: [String] = []
        var oneShot = false
        var index = 0
        while index < arguments.count {
            let argument = arguments[index]
            index += 1
            if argument == "--" {
                kept.append(contentsOf: arguments[(index - 1)...])
                break
            }
            guard argument.hasPrefix("-"), argument != "-" else {
                kept.append(argument)
                continue
            }
            let (name, joined) = split(argument)
            if claudeDropped.contains(name) { continue }
            if claudeDroppedWithValue.contains(name) {
                if joined == nil { index += 1 }
                continue
            }
            if name == "-c" || name == "--continue" {
                throw Refused(reason: "On the Mac, continue a run by its id: `claude -p --resume <session_id>`. `\(name)` would pick the most recent session in that folder, which may be one the person started themselves.")
            }
            if claudePlain.contains(name), joined == nil {
                if name == "-p" || name == "--print" { oneShot = true }
                kept.append(argument)
                continue
            }
            if claudeWithValue.contains(name) {
                kept.append(argument)
                if joined == nil {
                    guard index < arguments.count else { throw Refused(reason: "`\(name)` needs a value.") }
                    kept.append(arguments[index])
                    index += 1
                }
                continue
            }
            throw Refused(reason: "`\(name)` is not available for a Claude Code run on the Mac.")
        }
        guard oneShot else {
            throw Refused(reason: "Only one-shot runs work on the Mac: start it with `claude -p`.")
        }
        // In front: after a `--` it would be read as part of the prompt.
        return ["--permission-mode", "auto"] + kept
    }

    // MARK: Codex

    private static let codexDropped: Set<String> = [
        "--dangerously-bypass-approvals-and-sandbox", "--full-auto", "--approve-for-me", "--yolo",
    ]
    /// The folder is the one the person chose, whatever the command says.
    private static let codexDroppedWithValue: Set<String> = ["-C", "--cd", "-a", "--ask-for-approval"]
    private static let codexPlain: Set<String> = ["--json", "--skip-git-repo-check", "--ephemeral"]
    private static let codexWithValue: Set<String> = ["-m", "--model", "--color"]
    /// `-c key=value` can set anything, the sandbox included: only these keys.
    private static let codexConfigKeys: Set<String> = [
        "model", "model_reasoning_effort", "model_reasoning_summary", "model_verbosity",
    ]

    static func codex(_ arguments: [String]) throws -> [String] {
        guard let first = arguments.first, first == "exec" || first == "e" else {
            throw Refused(reason: "Only one-shot runs work on the Mac: start it with `codex exec`.")
        }
        var kept: [String] = []
        var readOnly = false
        var index = 1
        while index < arguments.count {
            let argument = arguments[index]
            index += 1
            if argument == "--" {
                kept.append(contentsOf: arguments[(index - 1)...])
                break
            }
            guard argument.hasPrefix("-"), argument != "-" else {
                kept.append(argument)
                continue
            }
            let (name, joined) = split(argument)
            func value() throws -> String {
                if let joined { return joined }
                guard index < arguments.count else { throw Refused(reason: "`\(name)` needs a value.") }
                index += 1
                return arguments[index - 1]
            }
            if codexDropped.contains(name) { continue }
            if codexDroppedWithValue.contains(name) {
                _ = try value()
                continue
            }
            if name == "-s" || name == "--sandbox" {
                // Read-only is stricter than the default here, so it is kept.
                if try value() == "read-only" { readOnly = true }
                continue
            }
            if name == "--last" || name == "--all" {
                throw Refused(reason: "On the Mac, continue a run by its id: `codex exec resume <thread_id>` (the id is in the first line of the earlier run's `--json` output). `\(name)` could pick a session the person started themselves.")
            }
            if name == "-c" || name == "--config" {
                let setting = try value()
                let key = String(setting.split(separator: "=", maxSplits: 1).first ?? "")
                guard codexConfigKeys.contains(key) else {
                    throw Refused(reason: "`-c \(key)` is not available for a Codex run on the Mac.")
                }
                kept.append(contentsOf: ["-c", setting])
                continue
            }
            if codexPlain.contains(name), joined == nil {
                kept.append(argument)
                continue
            }
            if codexWithValue.contains(name) {
                kept.append(contentsOf: [name, try value()])
                continue
            }
            throw Refused(reason: "`\(name)` is not available for a Codex run on the Mac.")
        }
        // Before a `resume`: these are options of `exec`, which `resume` does not take.
        return ["exec"] + (readOnly ? ["--sandbox", "read-only"] : ["--approve-for-me"]) + kept
    }

    /// `--name=value` as its two halves; a short option is never split.
    private static func split(_ argument: String) -> (name: String, value: String?) {
        guard argument.hasPrefix("--"), let equals = argument.firstIndex(of: "=") else { return (argument, nil) }
        return (String(argument[..<equals]), String(argument[argument.index(after: equals)...]))
    }

    // MARK: Claude Code on the agent computer's Anthropic key

    /// A relay key's shape (apps/mastra-runtime/src/claude-api-relay.ts):
    /// the agent, when it runs out, and a signature. Never an Anthropic key.
    /// `\z`, not `$`, which would let a trailing line break through.
    static let claudeApiKeyPattern = "^agentos-claude\\.[a-z0-9-]{1,65}\\.[0-9]{10}\\.[A-Za-z0-9_-]{43}\\z"

    /// What would outrank the key, or send the run to another provider, in
    /// Claude Code's own order: never let through to a run on the key.
    static let claudeApiKeyCleared = [
        "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
    ]

    /// The environment for a Claude Code run on the agent computer's Anthropic
    /// API key: a message sent with API key on in the model picker. The Mac's
    /// Claude Code is pointed at the relay on the agent computer (`relay`,
    /// its `/claude-api` on the port the Mac reaches it at) with the relay
    /// key the message's command was given. The real key stays in the agent
    /// computer, and the relay checks this one on every request.
    static func withClaudeApiKey(_ environment: [String: String], key: String, relay: String) throws -> [String: String] {
        guard key.range(of: claudeApiKeyPattern, options: .regularExpression) != nil else {
            throw Refused(reason: "That is not a key the agent computer gives out for Claude Code, so the run did not start.")
        }
        var result = environment
        for name in claudeApiKeyCleared { result[name] = nil }
        result["ANTHROPIC_API_KEY"] = key
        result["ANTHROPIC_BASE_URL"] = relay
        return result
    }

    // MARK: Folders

    /// A folder as it is compared and kept: no `..`, no symlink, no trailing slash.
    static func canonical(_ folder: String) -> String {
        URL(fileURLWithPath: folder, isDirectory: true).resolvingSymlinksInPath().standardizedFileURL.path
    }

    /// Folders that are never a project: everything, a whole disk, everyone's
    /// or this person's whole home, or one of the folders macOS keeps all of
    /// a person's files in. An agent working there could reach every file the
    /// person has. A project inside one of them is fine.
    static func tooWide(_ folder: String, home: String) -> Bool {
        let path = canonical(folder)
        let own = canonical(home)
        if path == "/" || path == "/Users" || path == "/Volumes" || path == own { return true }
        if path.hasPrefix("/Volumes/"), !path.dropFirst("/Volumes/".count).contains("/") { return true }
        return ["Documents", "Desktop", "Downloads", "Library"].contains { path == "\(own)/\($0)" }
    }

    /// The folder as approved for this agent, or nil. `approved` is the file
    /// the Mac app writes when the person picks a folder in the Finder.
    static func approved(_ folder: String, agent: String, in approved: [String: [String]]) -> String? {
        guard folder.hasPrefix("/") else { return nil }
        let path = canonical(folder)
        return (approved[agent] ?? []).contains(path) ? path : nil
    }

    // MARK: Worktrees

    /// The git worktrees of the repository `folder` is the top of: checkouts
    /// of the same project, usually beside it (`git worktree add
    /// ../<project>-<feature>`), which a coding tool makes when the
    /// repository's own instructions say to work in one. Each counts as the
    /// folder for the servers started there: they open in the agent's
    /// browser, are listed with a Stop, and stop when the app quits, like a
    /// server started in the folder itself.
    ///
    /// Read from git's own files, both ways, so a line written in one place
    /// does not make any folder count: `<folder>/.git/worktrees/<name>/gitdir`
    /// names `<worktree>/.git`, and that file names the entry back. A folder
    /// that is itself a worktree (its `.git` is a file) has none here. A
    /// worktree that is too wide (`tooWide`), or the folder or a folder
    /// around it, never counts.
    static func worktrees(of folder: String, home: String) -> [String] {
        linked(of: folder, home: home).map(\.worktree)
    }

    /// A worktree with git's entry for it: `<folder>/.git/worktrees/<name>`.
    struct Linked: Equatable {
        let worktree: String
        let entry: String
    }

    /// The worktrees of `folder` (`worktrees`), each with git's entry for it.
    static func linked(of folder: String, home: String) -> [Linked] {
        let root = canonical(folder)
        let gitDirectory = root + "/.git"
        var isDirectory: ObjCBool = false
        guard root != "/", FileManager.default.fileExists(atPath: gitDirectory, isDirectory: &isDirectory),
              isDirectory.boolValue,
              let names = try? FileManager.default.contentsOfDirectory(atPath: gitDirectory + "/worktrees")
        else { return [] }
        var found: [Linked] = []
        for name in names.sorted() where !name.hasPrefix(".") {
            let entry = canonical(gitDirectory + "/worktrees/" + name)
            guard let named = firstLine(of: entry + "/gitdir") else { continue }
            let dotGit = resolved(named, from: entry)
            guard dotGit.hasSuffix("/.git") else { continue }
            let worktree = canonical(String(dotGit.dropLast("/.git".count)))
            guard let back = firstLine(of: worktree + "/.git"), back.hasPrefix("gitdir:"),
                  canonical(resolved(String(back.dropFirst("gitdir:".count)).trimmingCharacters(in: .whitespaces), from: worktree)) == entry,
                  worktree != root, !root.hasPrefix(worktree + "/"), !tooWide(worktree, home: home),
                  !found.contains(where: { $0.worktree == worktree })
            else { continue }
            found.append(Linked(worktree: worktree, entry: entry))
        }
        return found
    }

    /// When git made this entry for a worktree, as the file system keeps it:
    /// seconds and nanoseconds. It tells one worktree from another made
    /// later at the same place. git makes the entry with the worktree and
    /// removes it with it; a commit, a checkout, `git worktree lock`, `repair`
    /// and `move`, `git gc` and `prune` all leave it as it is (tried on
    /// 2026-12-06, on APFS). Nil when the entry is no folder, or the file
    /// system keeps no such time.
    static func made(_ entry: String) -> String? {
        var info = stat()
        guard lstat(entry, &info) == 0, info.st_mode & S_IFMT == S_IFDIR, info.st_birthtimespec.tv_sec > 0 else { return nil }
        let nanoseconds = String(info.st_birthtimespec.tv_nsec)
        return "\(info.st_birthtimespec.tv_sec)." + String(repeating: "0", count: max(0, 9 - nanoseconds.count)) + nanoseconds
    }

    /// `folders` and the worktrees of each, for the checks that decide whose a server is.
    static func withWorktrees(_ folders: [String], home: String = NSHomeDirectory()) -> [String] {
        var all = folders
        for folder in folders {
            for worktree in worktrees(of: folder, home: home) where !all.contains(worktree) {
                all.append(worktree)
            }
        }
        return all
    }

    /// The checkout `folder` is a worktree of, or `folder` itself: the top of
    /// its repository either way. Two picked folders with the same answer are
    /// one repository, and a worktree made from either is a worktree of that
    /// checkout (CodingWorktreeWatch.swift counts their runs together). Only
    /// when git links the two both ways, by the same rule as `worktrees`.
    static func repository(of folder: String, home: String) -> String {
        let root = canonical(folder)
        guard let pointer = firstLine(of: root + "/.git"), pointer.hasPrefix("gitdir:") else { return root }
        // `<checkout>/.git/worktrees/<name>`, as git names a worktree's entry.
        let entry = canonical(resolved(String(pointer.dropFirst("gitdir:".count)).trimmingCharacters(in: .whitespaces), from: root))
        let parts = entry.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count > 4, parts[parts.count - 2] == "worktrees", parts[parts.count - 3] == ".git" else { return root }
        let checkout = canonical(parts.dropLast(3).joined(separator: "/"))
        return worktrees(of: checkout, home: home).contains(root) ? checkout : root
    }

    /// The first line of a small regular file (git's pointer files), or nil.
    static func firstLine(of path: String) -> String? {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: path),
              attributes[.type] as? FileAttributeType == .typeRegular,
              (attributes[.size] as? NSNumber)?.intValue ?? .max <= 4_096,
              let text = try? String(contentsOfFile: path, encoding: .utf8)
        else { return nil }
        let line = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// A path git wrote, which since git 2.48 may be relative to where it is kept.
    static func resolved(_ path: String, from directory: String) -> String {
        path.hasPrefix("/") ? path : URL(fileURLWithPath: path, relativeTo: URL(fileURLWithPath: directory, isDirectory: true)).standardizedFileURL.path
    }

    /// What the Mac app keeps: `{ "agents": { "<agent>": ["/folder", …] } }`.
    static func readApproved(_ file: URL) -> [String: [String]] {
        guard let data = try? Data(contentsOf: file),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let agents = object["agents"] as? [String: Any]
        else { return [:] }
        return agents.compactMapValues { ($0 as? [Any])?.compactMap { $0 as? String } }
    }

    // MARK: The list itself

    /// How many folders an agent's list keeps: no more than a person would look through.
    static let foldersKept = 20

    /// `folder` at the top of an agent's list, newest first, once, and no more
    /// than `foldersKept`.
    static func adding(_ folder: String, to list: [String]) -> [String] {
        Array(([folder] + list.filter { $0 != folder }).prefix(foldersKept))
    }

    /// An agent's name as the web app writes it (its slug), or nil: it becomes a key in the file.
    static func agentName(_ name: String) -> String? {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        return !name.isEmpty && name.count <= 128 && name.unicodeScalars.allSatisfy(allowed.contains) ? name : nil
    }

    /// A folder the web app can carry in a message: what `isMacFolder` in
    /// src/lib/chat/coding-repository.ts accepts. One it would not is never
    /// put on a list, where nobody could pick it.
    static func carried(_ folder: String) -> Bool {
        folder.hasPrefix("/") && folder.count > 1 && folder.utf16.count <= 1_024 && !folder.hasSuffix("/")
            && !folder.unicodeScalars.contains { $0.value < 0x20 || $0.value == 0x7f || $0 == "<" || $0 == ">" }
    }

    struct NotSaved: Error, CustomStringConvertible {
        let description: String
    }

    /// Change the list and save it, and return it as it now is. Two
    /// processes write it: the window (a folder picked in its Finder dialog,
    /// AppWindow.swift) and the VM tool (one picked in a browser that came in by
    /// the remote entrance, MacFolders.swift). Each holds a lock on a file
    /// beside it from reading to writing, so neither undoes what the other
    /// just did. An agent left with no folder is left out.
    @discardableResult
    static func changeApproved(_ file: URL, _ change: (inout [String: [String]]) -> Void) throws -> [String: [String]] {
        let lock = file.path + ".lock"
        let descriptor = open(lock, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw NotSaved(description: "could not open \(lock)") }
        defer { close(descriptor) }
        guard flock(descriptor, LOCK_EX) == 0 else { throw NotSaved(description: "could not lock \(lock)") }
        defer { flock(descriptor, LOCK_UN) }
        var folders = readApproved(file)
        change(&folders)
        folders = folders.filter { !$0.value.isEmpty }
        let data = try JSONSerialization.data(withJSONObject: ["agents": folders], options: [.prettyPrinted, .sortedKeys])
        try data.write(to: file, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        return folders
    }
}
