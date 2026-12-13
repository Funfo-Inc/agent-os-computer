import Foundation

/// Run with the source it checks, from the repository's root:
/// swiftc -parse-as-library local/mac/vm/Sources/agentos-vm/FrontDoor.swift \
///   local/mac/tests/FrontDoorTests.swift -o /tmp/check-front-door && /tmp/check-front-door
///
/// With `GATEWAY_SCRIPT_OUT=<file>` it also writes the gateway's whole start
/// script there, as the VM gets it, for trying in a container of the same
/// image (`public.ecr.aws/supabase/kong:2.8.1`). `GATEWAY_MAC` and
/// `GATEWAY_VM` are the two addresses to write in (the stand-in for the Mac,
/// and the container's own), `GATEWAY_ENTER_SECRET` and `GATEWAY_REMOTE_SECRET`
/// the two secrets (64 hex digits each), `GATEWAY_REMOTE_SOCKET` the socket
/// the remote entrance asks on. With `GATEWAY_UNFILLED=1` the addresses are
/// left as the files name them: nothing may then be signed in or answered.
@main
enum FrontDoorTests {
    static var failures = 0

    static func check(_ ok: Bool, _ what: String) {
        if ok { print("ok: \(what)") } else { failures += 1; print("FAIL: \(what)") }
    }

    static func resource(_ name: String) throws -> String {
        try String(contentsOfFile: "local/mac/vm/Sources/agentos-vm/Resources/\(name)", encoding: .utf8)
    }

    static func main() throws {
        let sources = FrontDoor.Sources(
            kong: try resource("kong.yml"), frontDoor: try resource("front-door.conf"),
            routes: try resource("front-door-routes.conf"), remoteEntrance: try resource("remote-entrance.conf"),
            check: try resource("remote_entrance.lua"))
        let environment = ProcessInfo.processInfo.environment
        let enter = environment["GATEWAY_ENTER_SECRET"] ?? String(repeating: "e", count: 64)
        let remote = FrontDoor.Remote(
            secret: environment["GATEWAY_REMOTE_SECRET"] ?? String(repeating: "a", count: 64),
            guestSocket: environment["GATEWAY_REMOTE_SOCKET"] ?? "/run/agent-os-remote.sock")

        // The addresses: only two plain, different IPv4 addresses are taken.
        check(FrontDoor.Network(mac: "192.168.64.1", vm: "192.168.64.2") != nil, "the Mac's address and the VM's")
        for (mac, vm, what) in [
            ("192.168.64.2", "192.168.64.2", "the same address twice"),
            ("", "192.168.64.2", "no address for the Mac"),
            ("192.168.64.1", "", "no address for the VM"),
            ("192.168.64.1/24", "192.168.64.2", "an address with its network's size"),
            ("192.168.64.1 ", "192.168.64.2", "a space"),
            ("192.168.064.1", "192.168.64.2", "a leading zero, which nginx never writes"),
            ("192.168.64", "192.168.64.2", "three numbers"),
            ("192.168.64.256", "192.168.64.2", "a number over 255"),
            ("fd00::1", "192.168.64.2", "an IPv6 address"),
            ("127.0.0.1", "192.168.64.2", "the loopback as the Mac"),
            ("192.168.64.1", "127.0.0.1", "the loopback as the VM"),
            ("0.0.0.0", "192.168.64.2", "no address in particular"),
            ("192.168.64.1|127.0.0.1", "192.168.64.2", "two addresses in one"),
            ("~^", "192.168.64.2", "a pattern"),
            ("192.168.64.1\"", "192.168.64.2", "a quote"),
            ("192.168.64.1\n", "192.168.64.2", "a new line"),
            ("１９２.168.64.1", "192.168.64.2", "digits that are not ASCII"),
        ] {
            check(FrontDoor.Network(mac: mac, vm: vm) == nil, "refused: \(what)")
        }

        // The files, with and without the remote entrance.
        let files = FrontDoor.files(sources, enterSecret: enter, remote: remote)
        check(files.map(\.name) == ["kong.yml", "front-door-routes.conf", "remote_entrance.lua", "front-door.conf"],
              "the four files, the front door's last")
        let local = FrontDoor.files(sources, enterSecret: enter, remote: nil)
        check(local.map(\.name) == ["kong.yml", "front-door-routes.conf", "front-door.conf"], "without the remote entrance, three")
        let frontDoor = files.last?.text ?? ""
        check(!frontDoor.contains("{{ENTER_SECRET}}") && frontDoor.contains(enter), "the sign-in secret is written in")
        check(!(local.last?.text ?? "").contains("listen 3120;") && frontDoor.contains("listen 3120;"),
              "the remote entrance is there only when asked for")
        let check_ = files.first { $0.name == "remote_entrance.lua" }?.text ?? ""
        check(!check_.contains("{{REMOTE_SECRET}}") && !check_.contains("{{REMOTE_SOCKET}}")
              && check_.contains(remote.secret) && check_.contains("unix:\(remote.guestSocket)"),
              "the remote entrance's secret and socket are written in")
        // The secret is in one file only: not the routes, not Kong's own.
        check(files.filter { $0.text.contains(enter) }.map(\.name) == ["front-door.conf"], "only the front door's file holds the secret")

        // The addresses are still to be filled in, in the one line that names the Mac.
        let pair = "\"\(FrontDoor.Network.macPlaceholder)|\(FrontDoor.Network.vmPlaceholder)\""
        check(frontDoor.components(separatedBy: pair).count == 2, "one line names the Mac's address and the VM's")
        check(frontDoor.components(separatedBy: FrontDoor.Network.macPlaceholder).count == 2
              && frontDoor.components(separatedBy: FrontDoor.Network.vmPlaceholder).count == 2,
              "and nothing else names either")

        let script = FrontDoor.startScript(files)
        let addresses = FrontDoor.Network(
            mac: environment["GATEWAY_MAC"] ?? "192.168.64.1", vm: environment["GATEWAY_VM"] ?? "192.168.64.2")
        guard let addresses else {
            check(false, "GATEWAY_MAC and GATEWAY_VM are two IPv4 addresses")
            exit(1)
        }
        let filled = addresses.fill(script)
        check(!filled.contains("{{"), "nothing is left to fill in")
        check(filled.contains("\"\(addresses.mac)|\(addresses.vm)\""), "the pair is the Mac's address, then the VM's")
        check(filled.components(separatedBy: "\"\(addresses.mac)|\(addresses.vm)\"").count == 2, "written once")
        check(filled.hasSuffix("\n") && filled.hasPrefix("cat <<'AGENT_OS_FILE_0' > /home/kong/kong.yml && "),
              "the files are written before Kong starts")
        check(filled.components(separatedBy: "\n").first?.hasSuffix("&& /docker-entrypoint.sh kong docker-start") == true,
              "then Kong's own start")

        // The shell must read it as written: check the syntax with sh itself.
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("front-door-\(getpid()).sh")
        try filled.write(to: file, atomically: true, encoding: .utf8)
        let sh = Process()
        sh.executableURL = URL(fileURLWithPath: "/bin/sh")
        sh.arguments = ["-n", file.path]
        try sh.run()
        sh.waitUntilExit()
        check(sh.terminationStatus == 0, "sh reads the script")
        try? FileManager.default.removeItem(at: file)

        if let out = environment["GATEWAY_SCRIPT_OUT"] {
            try (environment["GATEWAY_UNFILLED"] == "1" ? script : filled).write(toFile: out, atomically: true, encoding: .utf8)
            print("wrote \(out)")
        }

        if failures > 0 { print("\(failures) failed"); exit(1) }
        print("all passed")
    }
}
