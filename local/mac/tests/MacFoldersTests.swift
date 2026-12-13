import Foundation

/// Run with the sources it checks:
/// swiftc local/mac/vm/Sources/agentos-vm/MacFolders.swift \
///   local/mac/vm/Sources/agentos-vm/CodingPolicy.swift \
///   local/mac/tests/MacFoldersTests.swift -o /tmp/check-mac-folders && /tmp/check-mac-folders
@main
enum MacFoldersTests {
    static func check(_ condition: Bool, _ what: String, line: UInt = #line) {
        precondition(condition, "line \(line): \(what)")
    }

    static func main() throws {
        // A session of a browser this Mac approved (RemoteAccess.swift
        // answers this; RemoteAccessTests.swift checks it there).
        let pass = String(repeating: "ab", count: 32)
        let approved: (String) -> Bool = { $0 == pass }

        // A Mac of folders to look through.
        let root = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("mac-folders-\(UUID().uuidString)")
        let home = root.appendingPathComponent("home").path
        let fm = FileManager.default
        for folder in ["Documents", "Dev/alpha/.git", "Dev/beta", "Dev/.hidden", "Dev/App.app/Contents", "Dev/z<odd>"] {
            try fm.createDirectory(atPath: "\(home)/\(folder)", withIntermediateDirectories: true)
        }
        fm.createFile(atPath: "\(home)/Dev/notes.txt", contents: Data())
        try fm.createSymbolicLink(atPath: "\(home)/Dev/link-to-beta", withDestinationPath: "\(home)/Dev/beta")
        defer { try? fm.removeItem(at: root) }
        let file = root.appendingPathComponent("coding-folders.json")
        let canonicalHome = CodingPolicy.canonical(home)

        func ask(_ path: String, _ body: [String: Any], approved: ((String) -> Bool)? = approved) -> [String: Any] {
            MacFolders.answer(path, try! JSONSerialization.data(withJSONObject: body), file: file, approved: approved, home: home)
        }
        func code(_ answer: [String: Any]) -> String? { answer["code"] as? String }

        // Nothing while it is off, or without an approved session.
        check(code(ask("/host/coding/folders/list", ["pass": pass], approved: nil)) == "no_remote_entrance", "off")
        check(code(ask("/host/coding/folders/list", [:])) == "no_pass", "no pass")
        check(code(ask("/host/coding/folders/add", ["pass": String(repeating: "cd", count: 32), "agent": "codex", "folder": "\(home)/Dev/beta"])) == "no_pass", "a made-up pass adds nothing")
        check(CodingPolicy.readApproved(file).isEmpty, "nothing written")

        // Looking: folders only, no hidden ones unless asked, no app bundles, a link to a folder counts.
        let dev = ask("/host/coding/folders/browse", ["pass": pass, "path": "~/Dev"])
        let names = (dev["entries"] as? [[String: Any]] ?? []).compactMap { $0["name"] as? String }
        check(names == ["alpha", "beta", "link-to-beta", "z<odd>"], "\(names)")
        check(dev["path"] as? String == "\(canonicalHome)/Dev", "~ is home: \(dev["path"] ?? "")")
        check(dev["parent"] as? String == canonicalHome, "parent")
        check(dev["canChoose"] as? Bool == true, "a project folder can be chosen")
        let alpha = (dev["entries"] as? [[String: Any]])?.first
        check(alpha?["repository"] as? Bool == true, "alpha has .git")
        let withHidden = ask("/host/coding/folders/browse", ["pass": pass, "path": "\(home)/Dev", "hidden": true])
        check((withHidden["entries"] as? [[String: Any]] ?? []).contains { $0["name"] as? String == ".hidden" }, "hidden when asked")
        let start = ask("/host/coding/folders/browse", ["pass": pass])
        check(start["path"] as? String == canonicalHome && start["canChoose"] as? Bool == false, "home first, and it is too wide")
        check(code(ask("/host/coding/folders/browse", ["pass": pass, "path": "\(home)/Dev/notes.txt"])) == "not_found", "a file")
        check(code(ask("/host/coding/folders/browse", ["pass": pass, "path": "Dev"])) == "not_found", "not a full path")
        check(MacFolders.keptPrivate("\(canonicalHome)/Documents", home: home), "Documents is kept private")
        check(!MacFolders.keptPrivate("\(canonicalHome)/Dev", home: home), "Dev is not")
        check(MacFolders.keptPrivate("/Volumes/Backup", home: home) && !MacFolders.keptPrivate("/Volumes/Backup/x", home: home), "a disk")

        // Adding and removing, newest first, through a link to the folder it leads to.
        let added = ask("/host/coding/folders/add", ["pass": pass, "agent": "codex-34fbb13b", "folder": "\(home)/Dev/alpha"])
        check(added["ok"] as? Bool == true, "\(added)")
        _ = ask("/host/coding/folders/add", ["pass": pass, "agent": "codex-34fbb13b", "folder": "\(home)/Dev/link-to-beta"])
        check(CodingPolicy.readApproved(file)["codex-34fbb13b"] == ["\(canonicalHome)/Dev/beta", "\(canonicalHome)/Dev/alpha"], "\(CodingPolicy.readApproved(file))")
        let mode = (try fm.attributesOfItem(atPath: file.path)[.posixPermissions] as? NSNumber)?.intValue
        check(mode == 0o600, "the list is the person's only: \(String(mode ?? 0, radix: 8))")
        check(code(ask("/host/coding/folders/add", ["pass": pass, "agent": "codex", "folder": home])) == "too_wide", "home")
        check(code(ask("/host/coding/folders/add", ["pass": pass, "agent": "codex", "folder": "\(home)/Documents"])) == "too_wide", "Documents")
        check(code(ask("/host/coding/folders/add", ["pass": pass, "agent": "codex", "folder": "\(home)/Dev/z<odd>"])) == "bad_folder", "a name a message cannot carry")
        check(code(ask("/host/coding/folders/add", ["pass": pass, "agent": "../x", "folder": "\(home)/Dev/beta"])) == "bad_agent", "agent name")
        check(code(ask("/host/coding/folders/add", ["pass": pass, "agent": "codex", "folder": "\(home)/Dev/none"])) == "not_found", "missing")
        let listed = ask("/host/coding/folders/list", ["pass": pass])
        check((listed["agents"] as? [String: [String]])?.keys.sorted() == ["codex-34fbb13b"], "\(listed)")
        _ = ask("/host/coding/folders/remove", ["pass": pass, "agent": "codex-34fbb13b", "folder": "\(canonicalHome)/Dev/beta"])
        _ = ask("/host/coding/folders/remove", ["pass": pass, "agent": "codex-34fbb13b", "folder": "\(canonicalHome)/Dev/alpha"])
        check(CodingPolicy.readApproved(file).isEmpty, "an agent with no folder left is left out")

        // The list itself.
        let many = (1...25).map { "/p/\($0)" }
        let kept = many.reduce([String]()) { CodingPolicy.adding($1, to: $0) }
        check(kept.count == 20 && kept.first == "/p/25" && kept.last == "/p/6", "newest 20")
        check(CodingPolicy.adding("/p/10", to: kept).first == "/p/10" && CodingPolicy.adding("/p/10", to: kept).count == 20, "again moves to the top")
        check(CodingPolicy.agentName("codex-34fbb13b") != nil && CodingPolicy.agentName("a/b") == nil && CodingPolicy.agentName("") == nil, "agent names")
        check(CodingPolicy.carried("/Users/me/x") && !CodingPolicy.carried("/Users/me/x/") && !CodingPolicy.carried("rel")
              && !CodingPolicy.carried("/a\nb") && !CodingPolicy.carried("/a<b"), "carried")

        print("MacFoldersTests: all passed")
    }
}
