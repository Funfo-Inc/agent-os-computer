import Foundation

/// Folders for coding agents, picked in a browser that came in by the remote
/// entrance (docs/mac-coding-folder.md, "From another device").
///
/// In the Mac's window a folder gets on an agent's list through the window's
/// own Finder dialog (AppWindow.swift). A browser on another device has no
/// Finder, so it looks through this Mac's folders here and adds or removes
/// one: the person has the whole Mac from there, as at the Mac itself.
///
/// What nothing inside the VM may do is add a folder: an agent that could
/// would give itself any folder on the Mac. Everything in the VM can reach
/// the web app, and the web app signs the Mac's owner in without asking, so
/// a request from the web app proves nothing here. The session the remote
/// entrance gave a browser this Mac approved does (RemoteAccess.swift): the
/// web app passes the cookie on as the browser sent it, and it is checked
/// here against the browsers this process keeps. Every request needs it,
/// reading too. With the entrance off no session is good, and nothing here
/// answers.
///
///   POST /host/coding/folders/list    { pass }                    every agent's folders
///   POST /host/coding/folders/browse  { pass, path?, hidden? }    the folders in one folder
///   POST /host/coding/folders/add     { pass, agent, folder }     put one on an agent's list
///   POST /host/coding/folders/remove  { pass, agent, folder }     take one off it
///
/// A refusal is an answer (`ok: false`, a `code`), as for the coding runs.
enum MacFolders {
    struct Request: Decodable {
        var pass: String?
        var agent: String?
        var folder: String?
        var path: String?
        var hidden: Bool?
    }

    /// No more than a person would scroll through; the rest are left out and said to be.
    static let listedAtMost = 2_000

    /// How long a look waits on macOS. Opening a folder macOS keeps private
    /// (Documents, Desktop, Downloads, a removable disk) the first time has
    /// it ask on the Mac's screen whether Agent OS may, and the look waits
    /// for that answer, which someone on another device cannot give.
    static let lookWaits: DispatchTimeInterval = .seconds(8)

    /// `approved`: whether a session is one of a browser this Mac approved,
    /// nil while using this Mac from other devices is off.
    static func answer(
        _ path: String, _ body: Data, file: URL, approved: ((String) -> Bool)?, home: String = NSHomeDirectory()
    ) -> [String: Any] {
        guard let approved else {
            return refusal("no_remote_entrance", "Folders can be picked from another device only while using this Mac from other devices is on.")
        }
        guard let request = try? JSONDecoder().decode(Request.self, from: body) else {
            return refusal("bad_request", "The request could not be read.")
        }
        guard let pass = request.pass, approved(pass) else {
            return refusal("no_pass", "Only a browser this Mac approved can pick folders here.")
        }
        switch path {
        case "/host/coding/folders/list":
            return ["ok": true, "agents": CodingPolicy.readApproved(file)]
        case "/host/coding/folders/browse":
            return look(request.path, hidden: request.hidden == true, home: home)
        case "/host/coding/folders/add":
            return add(request.folder, agent: request.agent, file: file, home: home)
        default:
            return remove(request.folder, agent: request.agent, file: file)
        }
    }

    // MARK: Looking through the Mac's folders

    /// A box the look writes its answer into, read once it is done or the wait is over.
    private final class Answer: @unchecked Sendable {
        private let lock = NSLock()
        private var value: [String: Any]?
        func set(_ answer: [String: Any]) { lock.withLock { value = answer } }
        func get() -> [String: Any]? { lock.withLock { value } }
    }

    /// `browse`, waiting no longer than `lookWaits`: a look still held up by
    /// macOS is left to finish by itself, and says so.
    static func look(_ asked: String?, hidden: Bool, home: String) -> [String: Any] {
        let answer = Answer()
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.global(qos: .userInitiated).async {
            answer.set(browse(asked, hidden: hidden, home: home))
            done.signal()
        }
        if done.wait(timeout: .now() + lookWaits) == .timedOut {
            return refusal(
                "asking_on_mac",
                "macOS is asking on the Mac whether Agent OS may open this folder. Answer there, or allow it in System Settings → Privacy & Security → Files and Folders, then look again.")
        }
        return answer.get() ?? refusal("not_found", "That folder could not be read.")
    }

    /// The folders in one folder: `path` (a full path, or `~` and below it),
    /// else the person's home. Hidden ones (their names start with a dot)
    /// only when asked. Each says whether it is a git repository, without
    /// looking into the folders macOS keeps private: looking there could
    /// make it ask on the Mac for a folder the person did not open.
    static func browse(_ asked: String?, hidden: Bool, home: String) -> [String: Any] {
        let typed = (asked ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let expanded = typed.isEmpty || typed == "~" ? home : typed.hasPrefix("~/") ? home + typed.dropFirst(1) : typed
        guard expanded.hasPrefix("/") else {
            return refusal("not_found", "Type a full path, starting with / or ~.")
        }
        let folder = CodingPolicy.canonical(expanded)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: folder, isDirectory: &isDirectory), isDirectory.boolValue else {
            return refusal("not_found", "There is no folder at \(folder).")
        }
        let names: [String]
        do {
            names = try FileManager.default.contentsOfDirectory(atPath: folder)
        } catch {
            let code = ((error as NSError).userInfo[NSUnderlyingErrorKey] as? NSError)?.code
            if code == Int(EPERM) || code == Int(EACCES) || (error as NSError).code == NSFileReadNoPermissionError {
                return refusal(
                    "not_allowed",
                    "macOS does not let Agent OS open this folder. Allow it on the Mac in System Settings → Privacy & Security → Files and Folders.")
            }
            return refusal("not_found", "That folder could not be read.")
        }
        var entries: [[String: Any]] = []
        for name in names where hidden || !name.hasPrefix(".") {
            let path = folder == "/" ? "/" + name : folder + "/" + name
            var entryIsDirectory: ObjCBool = false
            // A link to a folder counts as the folder it leads to.
            guard FileManager.default.fileExists(atPath: path, isDirectory: &entryIsDirectory), entryIsDirectory.boolValue
            else { continue }
            // An app, a library bundle and the like are folders to the system, files to a person.
            if (try? URL(fileURLWithPath: path).resourceValues(forKeys: [.isPackageKey]))?.isPackage == true { continue }
            let repository = !keptPrivate(path, home: home) && FileManager.default.fileExists(atPath: path + "/.git")
            entries.append(["name": name, "path": path, "repository": repository])
        }
        entries.sort { ($0["name"] as! String).localizedStandardCompare($1["name"] as! String) == .orderedAscending }
        var answer: [String: Any] = [
            "ok": true,
            "path": folder,
            "home": CodingPolicy.canonical(home),
            "canChoose": CodingPolicy.carried(folder) && !CodingPolicy.tooWide(folder, home: home),
            "entries": Array(entries.prefix(listedAtMost)),
            "truncated": entries.count > listedAtMost,
        ]
        if folder != "/" { answer["parent"] = (folder as NSString).deletingLastPathComponent }
        return answer
    }

    /// The folders macOS asks about before an app may look inside: the
    /// person's Desktop, Documents and Downloads, the other folders of their
    /// own files, Library, and a disk other than the start disk.
    static func keptPrivate(_ path: String, home: String) -> Bool {
        let own = CodingPolicy.canonical(home)
        if path.hasPrefix("/Volumes/"), !path.dropFirst("/Volumes/".count).contains("/") { return true }
        return ["Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Library"]
            .contains { path == "\(own)/\($0)" }
    }

    // MARK: Changing the list

    static func add(_ folder: String?, agent: String?, file: URL, home: String) -> [String: Any] {
        guard let agent = agent.flatMap(CodingPolicy.agentName) else {
            return refusal("bad_agent", "That is not an agent's name.")
        }
        guard let folder, folder.hasPrefix("/") else {
            return refusal("not_found", "A folder is named by its full path.")
        }
        let path = CodingPolicy.canonical(folder)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue else {
            return refusal("not_found", "There is no folder at \(path).")
        }
        if CodingPolicy.tooWide(path, home: home) {
            return refusal("too_wide", "An agent working in this folder could reach every file you have. Choose the folder of one project.")
        }
        guard CodingPolicy.carried(path) else {
            return refusal("bad_folder", "This folder's path cannot be used: rename the folders on its way that have < or > in their names.")
        }
        do {
            let folders = try CodingPolicy.changeApproved(file) { $0[agent] = CodingPolicy.adding(path, to: $0[agent] ?? []) }
            return ["ok": true, "agents": folders, "chosen": ["agent": agent, "folder": path]]
        } catch {
            return refusal("not_saved", "The list could not be saved: \(error)")
        }
    }

    static func remove(_ folder: String?, agent: String?, file: URL) -> [String: Any] {
        guard let agent = agent.flatMap(CodingPolicy.agentName), let folder else {
            return refusal("bad_agent", "Name the agent and the folder.")
        }
        do {
            let folders = try CodingPolicy.changeApproved(file) { $0[agent] = ($0[agent] ?? []).filter { $0 != folder } }
            return ["ok": true, "agents": folders]
        } catch {
            return refusal("not_saved", "The list could not be saved: \(error)")
        }
    }

    private static func refusal(_ code: String, _ message: String) -> [String: Any] {
        ["ok": false, "code": code, "message": message]
    }
}
