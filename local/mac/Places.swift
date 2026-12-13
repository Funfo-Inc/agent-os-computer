import Foundation

/// The two copies of Agent OS the window can show: the one this Mac runs in
/// its VM, and Agent OS Cloud, the same web app run by us, which a person
/// signs in to with an emailed code. A window shows one at a time, and the
/// app opens as many windows as the person asks for (AppWindow.swift).
enum Place: String {
    case mac, cloud

    var name: String { self == .mac ? "This Mac" : "Agent OS Cloud" }
}

/// Which copy an address belongs to, if any.
///
/// Two questions, asked of two kinds of address:
///
///   - `page(scheme:host:port:)`: is this exactly the web app's own origin?
///     Only such a page may talk to the window (record this Mac's sound, ask
///     what macOS allows, pick a coding folder). It is asked of the origin a
///     message came from, so a page an agent wrote, which runs in a frame of
///     its own origin, never qualifies.
///   - `window(_:)`: may this address be shown in the window at all? The
///     window keeps both copies, and the other addresses this Mac's copy
///     uses (its sign-in and data on their own ports). Anything else goes to
///     the person's own browser, and so does any other port on this Mac: a
///     program, most often a server an agent started. A cloud a developer
///     runs on this Mac is the cloud, not a program.
struct Places {
    /// This Mac's web app: `http://127.0.0.1:3110`.
    let mac: URL
    /// Agent OS Cloud: `https://www.agent-os.sh`, unless a developer chose another.
    let cloud: URL
    /// The ports on this Mac that are Agent OS itself.
    let appPorts: Set<Int>

    static let defaultCloud = URL(string: "https://www.agent-os.sh")!

    /// Where Agent OS Cloud is: a developer's choice (`AGENT_OS_CLOUD_URL`,
    /// a preview, say), the address the app was built with, or ours. Only an
    /// `https` address, or `http` on this Mac, counts.
    static func cloudAddress(environment: String?, built: String?) -> URL {
        for candidate in [environment, built] {
            guard let text = candidate?.trimmingCharacters(in: .whitespaces), !text.isEmpty,
                  let url = URL(string: text), let host = url.host, !host.isEmpty,
                  url.scheme == "https" || (url.scheme == "http" && isThisMac(host))
            else { continue }
            var parts = URLComponents()
            parts.scheme = url.scheme
            parts.host = host
            parts.port = url.port
            if let origin = parts.url { return origin }
        }
        return defaultCloud
    }

    static func isThisMac(_ host: String) -> Bool {
        host == "127.0.0.1" || host == "localhost" || host == "::1" || host.hasSuffix(".localhost")
    }

    /// The web address a copy opens at.
    func address(of place: Place) -> URL { place == .mac ? mac : cloud }

    /// The page the window first shows of a copy. Agent OS Cloud's is the app,
    /// not its landing page: there a person who is signed out is asked to sign
    /// in, and one who is signed in sees their agent computer. This Mac's
    /// address goes to the app by itself.
    func firstPage(of place: Place) -> URL { place == .mac ? mac : cloud.appendingPathComponent("app") }

    /// A copy's origin as its page's `location.origin` says it: the port only
    /// when it is not the scheme's own.
    func origin(of place: Place) -> String {
        let home = address(of: place)
        let scheme = home.scheme ?? "https"
        let host = home.host ?? ""
        guard let port = home.port, port != Self.port(nil, scheme) else { return "\(scheme)://\(host)" }
        return "\(scheme)://\(host):\(port)"
    }

    /// The copy whose web app has exactly this origin. `port` is nil or 0 for
    /// the scheme's own port (a security origin says 0).
    func page(scheme: String?, host: String?, port: Int?) -> Place? {
        guard let scheme = scheme?.lowercased(), let host = host?.lowercased() else { return nil }
        for place in [Place.cloud, .mac] {
            let home = address(of: place)
            if scheme == home.scheme, host == home.host?.lowercased(),
               Self.port(port, scheme) == Self.port(home.port, scheme) {
                return place
            }
        }
        return nil
    }

    func page(_ url: URL?) -> Place? {
        guard let url else { return nil }
        return page(scheme: url.scheme, host: url.host, port: url.port)
    }

    /// The copy an address in the window belongs to, or nil for one that
    /// leaves the window.
    func window(_ url: URL) -> Place? {
        if let place = page(url) { return place }
        guard let host = url.host, url.scheme == "http" || url.scheme == "https",
              host == "127.0.0.1" || host == "localhost"
        else { return nil }
        return appPorts.contains(Self.port(url.port, url.scheme ?? "http")) ? .mac : nil
    }

    private static func port(_ port: Int?, _ scheme: String) -> Int {
        if let port, port != 0 { return port }
        return scheme == "https" ? 443 : 80
    }
}

/// The folder in `~/Library/Application Support` where a copy of the app keeps
/// everything (the kernel, images, disks, this Mac's secrets) when nothing
/// names another (`AGENT_OS_HOME`).
///
/// The real app's is "Agent OS", whatever its name says. A development copy
/// (`local/mac/dev.sh` builds "Agent OS Dev" and "Agent OS New User", with
/// identifiers under the real one) keeps to the folder of its own name, and
/// never gets the real one: opened from Finder or Spotlight, with nothing set,
/// it used to open on the real app's folder and run a branch's code on a
/// person's own agents and chats.
enum DataFolder {
    static let real = "Agent OS"
    static let realIdentifier = "sh.agent-os.local"
    static let development = "Agent OS Dev"

    static func name(identifier: String?, appName: String?) -> String {
        guard let identifier, identifier.hasPrefix(realIdentifier + ".") else { return real }
        guard let appName = appName?.trimmingCharacters(in: .whitespaces),
              !appName.isEmpty, appName != real,
              !appName.contains("/"), appName != ".", appName != ".." else { return development }
        return appName
    }
}
