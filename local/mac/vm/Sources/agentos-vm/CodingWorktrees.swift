import Foundation

/// A git worktree of a picked folder, named for one chat's coding runs
/// (docs/mac-coding-folder.md, "Worktrees").
///
/// The agent names the worktree by its folder's name only (`project-feature`),
/// when it opens the folder for a chat (`mac_folder_open` with `worktree`).
/// The web app signs the name into the chat's pass with the folder, and every
/// run started with that pass starts in the worktree instead of the folder.
/// The name is turned into a path here and nowhere else, at the moment a run
/// starts: only a worktree git links both ways to a folder picked for that
/// agent (`CodingPolicy.worktrees`), and only when exactly one has the name.
/// Anything else is refused before anything starts: a run never falls back to
/// the folder when the worktree asked for is not there.
///
/// Each run that did start in a worktree is written down for its chat, so the
/// web app's chat list can show which worktree the chat worked in. That list
/// gives names and branches only, never a path, and drops a worktree that is
/// gone, no longer linked, or whose folder is no longer picked for the agent.
///
/// A second kind of line is written beside those (`Launch.seen`): a worktree
/// a chat's run made while it ran and was then seen working in, though the
/// run started in the folder (CodingWorktreeWatch.swift). It is weaker than a
/// start, and is kept so: a sighting never replaces or pushes out the record
/// of a run that started in a worktree, and it is the only kind that is ever
/// taken back.
///
/// A line is about one worktree, not about a place (`Launch.made`). When the
/// worktree is removed and another is made at the same place, a line that
/// says which worktree it was is not shown for the new one. A line from
/// before that was kept says nothing of it, and is shown as it always was.
enum CodingWorktrees {
    enum Resolution: Equatable {
        case found(String)
        case invalid
        case notFound
        case ambiguous
    }

    /// A worktree's folder name as the agent may give it: letters, digits,
    /// dots, dashes and underscores, starting with a letter or digit. No
    /// slash, so never a path, and never `.` or `..`.
    static func isName(_ name: String) -> Bool {
        let scalars = Array(name.unicodeScalars)
        guard (1...100).contains(scalars.count), let first = scalars.first, isAlphanumeric(first) else { return false }
        return scalars.allSatisfy { isAlphanumeric($0) || $0 == "." || $0 == "_" || $0 == "-" }
    }

    private static func isAlphanumeric(_ scalar: Unicode.Scalar) -> Bool {
        ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar) || ("0"..."9").contains(scalar)
    }

    /// The one worktree of `folder` (approved and canonical) whose folder is
    /// named `name`, or why there is none.
    static func resolve(_ name: String, of folder: String, personHome: String = NSHomeDirectory()) -> Resolution {
        guard isName(name) else { return .invalid }
        let matches = named(name, of: folder, personHome: personHome)
        switch matches.count {
        case 0: return .notFound
        case 1: return .found(matches[0].worktree)
        default: return .ambiguous
        }
    }

    /// The worktrees of `folder` whose folder is named `name`, each with git's entry for it.
    private static func named(_ name: String, of folder: String, personHome: String) -> [CodingPolicy.Linked] {
        CodingPolicy.linked(of: folder, home: personHome).filter { URL(fileURLWithPath: $0.worktree).lastPathComponent == name }
    }

    /// When git made its entry for `worktree`, a worktree of `folder`
    /// (`CodingPolicy.made`): what a line keeps to say which worktree it is
    /// about. Nil when it is no worktree of the folder, or no such time is kept.
    static func made(_ worktree: String, of folder: String, personHome: String = NSHomeDirectory()) -> String? {
        CodingPolicy.linked(of: folder, home: personHome).first { $0.worktree == worktree }.flatMap { CodingPolicy.made($0.entry) }
    }

    /// The refusal for a name that does not resolve: a code the web app keeps
    /// and a message for the agent.
    static func refusal(_ resolution: Resolution, name: String) -> (code: String, message: String)? {
        switch resolution {
        case .found:
            return nil
        case .invalid:
            return ("worktree_invalid",
                    "That is not a worktree name. Give only the name of the worktree's folder, like project-feature: letters, digits, dots, dashes and underscores, no slash.")
        case .notFound:
            return ("worktree_not_found",
                    "No git worktree named \(name) belongs to this folder on this Mac. Make it first in a run started in the folder (`git worktree add ../\(name) -b <branch>`), then call mac_folder_open again with that name. Nothing was started.")
        case .ambiguous:
            return ("worktree_ambiguous",
                    "More than one worktree of this folder is named \(name), so it is not clear which one to use. Ask the person which one, or use another worktree. Nothing was started.")
        }
    }

    // MARK: What a worktree has checked out

    struct Head: Equatable {
        /// The branch checked out, or nil when it is on a commit (detached).
        let branch: String?
        /// The commit's short hash when detached, or nil on a branch.
        let commit: String?
    }

    /// Read from git's own files (`<worktree>/.git` → its `HEAD`), without
    /// running git. Nil when they cannot be read or say something else.
    static func head(of worktree: String) -> Head? {
        guard let pointer = CodingPolicy.firstLine(of: worktree + "/.git"), pointer.hasPrefix("gitdir:") else { return nil }
        let gitDirectory = CodingPolicy.resolved(
            String(pointer.dropFirst("gitdir:".count)).trimmingCharacters(in: .whitespaces), from: worktree)
        guard let head = CodingPolicy.firstLine(of: gitDirectory + "/HEAD") else { return nil }
        let prefix = "ref: refs/heads/"
        if head.hasPrefix(prefix) {
            let branch = String(head.dropFirst(prefix.count))
            guard !branch.isEmpty, branch.utf8.count <= 255,
                  !branch.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f })
            else { return nil }
            return Head(branch: branch, commit: nil)
        }
        let hex = head.unicodeScalars.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }
        guard hex, head.count == 40 || head.count == 64 else { return nil }
        return Head(branch: nil, commit: String(head.prefix(9)))
    }

    // MARK: The runs that started in one

    /// A run that started in a worktree, as written down. Kept in the Mac
    /// app's own folder, which the agent computer cannot reach.
    struct Launch: Codable, Equatable {
        let agent: String
        let chat: String
        let folder: String
        let worktree: String
        let at: Double
        /// True for a worktree a run was only seen working in
        /// (CodingWorktreeWatch.swift). Absent for one a run started in, so
        /// those are written exactly as before, and a file from before
        /// sightings reads as starts, which is what it holds.
        var seen: Bool? = nil
        /// Which worktree: when git made its entry for it (`CodingPolicy.made`).
        /// Another worktree made later at the same place has another time,
        /// and this line is not about that one. Absent in a line from before
        /// this was kept (every line of a Mac app up to 2026-12-05), and in a
        /// start whose time could not be read: such a start is shown for
        /// whatever worktree is at that place, as it always was.
        var made: String? = nil

        var isSighting: Bool { seen == true }

        /// Whether this line is about the worktree git made at `now`. A start
        /// that does not say which one it was is about whatever is there. A
        /// sighting always says, and one that does not is about nothing.
        func isAbout(_ now: String?) -> Bool {
            guard let made else { return !isSighting }
            return made == now
        }
    }

    /// The newest worktrees kept for one chat, and the most chats kept.
    static let keptPerChat = 6
    static let keptChats = 2_000

    private static let lock = NSLock()

    /// Writes down a run that started. Only a chat id the web app writes (a
    /// UUID); one place once per chat, newest first. It takes the place of
    /// a sighting there for that chat, and of an earlier start there.
    static func record(_ launch: Launch, in file: URL) {
        guard isChatId(launch.chat) else { return }
        let entry = Launch(
            agent: launch.agent, chat: launch.chat.lowercased(), folder: launch.folder, worktree: launch.worktree, at: launch.at,
            made: launch.made)
        lock.lock()
        defer { lock.unlock() }
        var launches = read(file).filter {
            !($0.agent == entry.agent && $0.chat == entry.chat && $0.worktree == entry.worktree)
        }
        launches.insert(entry, at: 0)
        write(bounded(launches), to: file)
    }

    /// Writes down a worktree a chat's run was seen working in: the one git
    /// made at `made`. Never over what is already there for that chat and
    /// that worktree: a run that started in it stays the record, and an
    /// earlier sighting keeps its time. A start is never taken out here, not
    /// even one of a worktree that was at this place before: only an earlier
    /// sighting of such a worktree gives way.
    static func recordSeen(agent: String, chat: String, folder: String, worktree: String, made: String, at: Double, in file: URL) {
        guard isChatId(chat) else { return }
        let entry = Launch(agent: agent, chat: chat.lowercased(), folder: folder, worktree: worktree, at: at, seen: true, made: made)
        lock.lock()
        defer { lock.unlock() }
        var launches = read(file)
        func isHere(_ launch: Launch) -> Bool {
            launch.agent == entry.agent && launch.chat == entry.chat && launch.worktree == entry.worktree
        }
        guard !launches.contains(where: { isHere($0) && $0.isAbout(made) }) else { return }
        launches.removeAll { isHere($0) && $0.isSighting }
        launches.insert(entry, at: 0)
        write(bounded(launches), to: file)
    }

    /// Takes a sighting back, when it turned out not to be clear whose
    /// worktree it is. Only a sighting: a run that started in the worktree
    /// stays written down.
    static func forgetSeen(agent: String, chat: String, worktree: String, in file: URL) {
        let chat = chat.lowercased()
        lock.lock()
        defer { lock.unlock() }
        let launches = read(file)
        let kept = launches.filter { !($0.isSighting && $0.agent == agent && $0.chat == chat && $0.worktree == worktree) }
        guard kept.count != launches.count else { return }
        write(kept, to: file)
    }

    /// Newest first, at most `keptPerChat` for a chat and `keptChats` chats.
    /// The runs that started in a worktree are counted before the sightings:
    /// a sighting takes a place only when one is left over, in its chat's six
    /// and among the chats.
    static func bounded(_ launches: [Launch]) -> [Launch] {
        var perChat: [String: Int] = [:]
        var chats: [String] = []
        var kept: [Launch] = []
        let newestFirst = launches.sorted(by: { $0.at > $1.at })
        for launch in newestFirst.filter({ !$0.isSighting }) + newestFirst.filter(\.isSighting) {
            let key = launch.agent + "\n" + launch.chat
            let count = perChat[key] ?? 0
            if count == 0 {
                guard chats.count < keptChats else { continue }
                chats.append(key)
            }
            guard count < keptPerChat else { continue }
            perChat[key] = count + 1
            kept.append(launch)
        }
        return kept.sorted(by: { $0.at > $1.at })
    }

    /// The worktrees this agent's runs for this chat started in, and after
    /// them the ones a run of it was seen working in, that are still there,
    /// still linked to a folder still picked for the agent, still the only
    /// one with their name, and still the worktree the line is about
    /// (`Launch.isAbout`): names and what each has checked out, newest first
    /// within each kind. Never a path.
    static func listed(
        agent: String, chat: String, approved: [String: [String]], in file: URL, personHome: String = NSHomeDirectory()
    ) -> [[String: String]] {
        guard isChatId(chat) else { return [] }
        let chat = chat.lowercased()
        lock.lock()
        let launches = read(file)
        lock.unlock()
        var listed: [[String: String]] = []
        var names: Set<String> = []
        let own = launches.filter { $0.agent == agent && $0.chat == chat }.sorted(by: { $0.at > $1.at })
        for launch in own.filter({ !$0.isSighting }) + own.filter(\.isSighting) {
            let name = URL(fileURLWithPath: launch.worktree).lastPathComponent
            guard !names.contains(name), isName(name),
                  let folder = CodingPolicy.approved(launch.folder, agent: agent, in: approved),
                  case let matches = named(name, of: folder, personHome: personHome),
                  matches.count == 1, matches[0].worktree == launch.worktree,
                  launch.isAbout(CodingPolicy.made(matches[0].entry)),
                  let head = head(of: launch.worktree)
            else { continue }
            names.insert(name)
            if let branch = head.branch {
                listed.append(["name": name, "branch": branch])
            } else if let commit = head.commit {
                listed.append(["name": name, "commit": commit])
            }
        }
        return listed
    }

    /// A chat's id: a UUID, as the web app writes it.
    static func isChatId(_ text: String) -> Bool {
        text.utf8.count == 36 && UUID(uuidString: text) != nil
    }

    private static func read(_ file: URL) -> [Launch] {
        guard let data = try? Data(contentsOf: file),
              let launches = try? JSONDecoder().decode([Launch].self, from: data)
        else { return [] }
        return launches
    }

    /// Only this person may read it: it holds the paths of their projects.
    private static func write(_ launches: [Launch], to file: URL) {
        guard let data = try? JSONEncoder().encode(launches) else { return }
        let temporary = file.deletingLastPathComponent()
            .appendingPathComponent(".\(file.lastPathComponent).\(getpid()).\(UUID().uuidString.prefix(8))")
        guard FileManager.default.createFile(atPath: temporary.path, contents: data, attributes: [.posixPermissions: 0o600]) else {
            return
        }
        if rename(temporary.path, file.path) != 0 {
            try? FileManager.default.removeItem(at: temporary)
        }
    }
}
