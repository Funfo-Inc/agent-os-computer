import Foundation

/// The gateway's files, as they are written into its container: the front
/// door (`Resources/front-door.conf`, `front-door-routes.conf`), the remote
/// entrance beside it (`remote-entrance.conf`, `remote_entrance.lua`) and
/// Kong's own routing (`kong.yml`).
///
/// Nothing here needs the VM: the files are text, and what is filled in is
/// passed in. So the same code makes them for a start (Stack.swift) and for
/// trying them in a container of the same image
/// (`local/mac/tests/FrontDoorTests.swift`).
enum FrontDoor {
    /// The resources, as text.
    struct Sources {
        var kong: String
        var frontDoor: String
        var routes: String
        var remoteEntrance: String
        var check: String
    }

    /// The remote entrance's side of the socket it asks the VM tool on.
    struct Remote {
        var secret: String
        var guestSocket: String
    }

    /// Where the gateway's container keeps the files.
    static let folder = "/home/kong"

    /// The files, in the order they are written. `enterSecret` is filled in
    /// here; the two addresses are not, because the VM's network does not
    /// exist yet (`Network.fill`).
    static func files(_ sources: Sources, enterSecret: String, remote: Remote?) -> [(name: String, text: String)] {
        var frontDoor = sources.frontDoor
        var files = [("kong.yml", sources.kong), ("front-door-routes.conf", sources.routes)]
        if let remote {
            frontDoor += "\n" + sources.remoteEntrance
            let check = sources.check
                .replacingOccurrences(of: "{{REMOTE_SECRET}}", with: remote.secret)
                .replacingOccurrences(of: "{{REMOTE_SOCKET}}", with: remote.guestSocket)
            files.append(("remote_entrance.lua", check))
        }
        // The secret the front door hands the web app's sign-in route with a
        // connection from the Mac, or from a browser past the remote
        // entrance's check: only those may be signed in as the owner.
        files.append(("front-door.conf", frontDoor.replacingOccurrences(of: "{{ENTER_SECRET}}", with: enterSecret)))
        return files
    }

    /// The gateway's start command: the files written, then Kong's own start.
    static func startScript(_ files: [(name: String, text: String)]) -> String {
        writing(files, into: folder, then: "/docker-entrypoint.sh kong docker-start")
    }

    /// A shell script that writes each file into `folder`, as it is, and
    /// then runs `command`. Each file is a quoted here-document, so nothing in
    /// it is read by the shell, under a closing word no file has a line of.
    static func writing(_ files: [(name: String, text: String)], into folder: String, then command: String) -> String {
        var commands: [String] = []
        var bodies = ""
        for (index, file) in files.enumerated() {
            let lines = Set(file.text.components(separatedBy: "\n"))
            var end = "AGENT_OS_FILE_\(index)"
            while lines.contains(end) { end += "_" }
            commands.append("cat <<'\(end)' > \(folder)/\(file.name)")
            bodies += file.text + (file.text.hasSuffix("\n") ? "" : "\n") + end + "\n"
        }
        commands.append(command)
        return commands.joined(separator: " && ") + "\n" + bodies
    }

    /// The two addresses the front door tells the Mac by: the Mac's own on
    /// the VM's private network, and the VM's.
    ///
    /// Everything in the VM shares one network, so a command an agent runs
    /// reaches the front door from any address the VM has, and at any of
    /// them. Only the Mac's connections come from the Mac's address to the
    /// VM's, and only those are handed the owner's sign-in secret, or
    /// answered at all by the remote entrance (front-door.conf). The pair is
    /// known when the network is made (Machine.swift), after the files are
    /// put together, so the files name it with two placeholders that are
    /// filled in then.
    ///
    /// A file left unfilled matches no connection: nobody is signed in and
    /// the remote entrance answers nobody. The app is then of no use, so a
    /// start without two such addresses stops instead (`init?` is nil).
    struct Network: Equatable, Sendable {
        static let macPlaceholder = "{{MAC_ADDRESS}}"
        static let vmPlaceholder = "{{VM_ADDRESS}}"

        let mac: String
        let vm: String

        /// Nil unless both are IPv4 addresses written the one way nginx
        /// writes them (`192.168.64.1`), and they differ: anything else
        /// would never match, or would match the VM itself.
        init?(mac: String, vm: String) {
            guard FrontDoor.isIPv4(mac), FrontDoor.isIPv4(vm), mac != vm else { return nil }
            // The VM's own addresses are never the Mac.
            guard !mac.hasPrefix("127."), !vm.hasPrefix("127."), mac != "0.0.0.0", vm != "0.0.0.0" else { return nil }
            self.mac = mac
            self.vm = vm
        }

        /// The gateway's start command with both addresses written in.
        func fill(_ text: String) -> String {
            text.replacingOccurrences(of: Self.macPlaceholder, with: mac)
                .replacingOccurrences(of: Self.vmPlaceholder, with: vm)
        }
    }

    /// Four numbers from 0 to 255 with dots between, and nothing else: no
    /// spaces, no signs, no leading zeros.
    static func isIPv4(_ text: String) -> Bool {
        let parts = text.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        return parts.allSatisfy { part in
            guard (1...3).contains(part.count), part.allSatisfy({ $0.isASCII && $0.isNumber }), let value = Int(part)
            else { return false }
            return value <= 255 && String(value) == part
        }
    }
}
