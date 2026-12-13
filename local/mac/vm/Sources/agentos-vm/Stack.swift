import Foundation

/// One container of the stack: which image, how it starts, what it keeps.
struct ContainerSpec: Decodable {
    var name: String
    var image: String
    /// The command, when it is not the image's own.
    var arguments: [String]?
    var environment: [String: String]
    var disks: [DiskSpec]?
    var memoryMb: Int?
    /// The size of the disk the image is unpacked onto.
    var rootGb: Int?
    /// Socket files on the Mac that this container alone can reach.
    var sockets: [SocketSpec]?
    /// Empty `/tmp` before the container starts. A container in the cloud
    /// starts with a fresh one; here the disk the image is unpacked onto is
    /// kept between starts, so a lock file a process left behind (the browser
    /// display's `/tmp/.X99-lock`) would block it at every later start.
    /// Needs `sh` and `find` in the image.
    var freshTmp: Bool? = nil
}

struct SocketSpec: Decodable {
    /// The socket file on the Mac.
    var host: String
    /// Where it appears in the container.
    var guest: String
    /// Who in the container may use it. Unset is root only (0o600): the web
    /// app runs as root. Machine.swift always passes a mode on, because the
    /// VM's agent reads none as 0 and makes the file with no permissions.
    var mode: UInt16? = nil
}

/// A disk file on the Mac that outlives the container: the database, the file
/// store, the agent computer's home. Sizes are ceilings; the file only takes
/// what is written to it.
struct DiskSpec: Decodable {
    var name: String
    var path: String
    var sizeGb: Int
}

private struct StackFile: Decodable {
    var containers: [ContainerSpec]
}

enum Stack {
    /// The data stack, from `Resources/stack.json` (written by
    /// `tools/derive-stack.py`), with this machine's secrets filled in, plus
    /// the gateway in front of it. With `remote`, the front door also has the
    /// remote entrance, which asks this tool about each browser over that
    /// socket (RemoteAccess.swift).
    ///
    /// The stack's file is the Supabase CLI's settings for a developer's
    /// machine. Two containers get this edition's own rules on top, because
    /// everything in the VM shares one network with the agent computer: the
    /// database (DatabaseRules.swift) and the sign-in service
    /// (SignInRules.swift).
    static func dataStack(secrets: Secrets, remote: RemoteEntrance? = nil, enterSecret: String) throws -> [ContainerSpec] {
        let file = try JSONDecoder().decode(StackFile.self, from: try resource("stack.json"))
        var containers = try file.containers.map { spec -> ContainerSpec in
            var spec = spec
            spec.arguments = spec.arguments?.map(secrets.fill)
            spec.environment = spec.environment.mapValues(secrets.fill)
            // The database asks for a password on 127.0.0.1 too.
            if spec.name == database {
                guard let command = DatabaseRules.command(spec.arguments) else {
                    throw VMError("the database's start command changed: its sign-in rules cannot be written")
                }
                spec.arguments = command
            }
            // The sign-in service mails no code and takes no sign-up.
            if spec.name == signIn {
                spec.environment = SignInRules.environment(spec.environment)
            }
            return spec
        }
        // A stack whose containers were renamed would start with the CLI's
        // settings: noticed here, not started.
        for name in [database, signIn] where !containers.contains(where: { $0.name == name }) {
            throw VMError("the stack has no \(name) container: its rules cannot be set")
        }
        containers.append(try gateway(remote: remote, enterSecret: enterSecret))
        return containers
    }

    static let database = "db"
    static let signIn = "auth"

    /// Kong, with our own routing file written into it as it starts, and the
    /// front door: the one address the page is opened on, which carries the
    /// web app, the data API and the agent computer's sockets
    /// (`Resources/front-door.conf`, plain nginx that Kong includes, and what
    /// it does with a request, `Resources/front-door-routes.conf`). With
    /// `remote`, the remote entrance beside it
    /// (`Resources/remote-entrance.conf` and `remote_entrance.lua`).
    ///
    /// The files are put together in FrontDoor.swift. They name the Mac's
    /// address and the VM's with two placeholders, which Machine.swift fills
    /// in once the VM's network is made.
    private static func gateway(remote: RemoteEntrance?, enterSecret: String) throws -> ContainerSpec {
        func text(_ name: String) throws -> String { String(decoding: try resource(name), as: UTF8.self) }
        let sources = FrontDoor.Sources(
            kong: try text("kong.yml"), frontDoor: try text("front-door.conf"),
            routes: try text("front-door-routes.conf"), remoteEntrance: try text("remote-entrance.conf"),
            check: try text("remote_entrance.lua"))
        var environment = [
            "KONG_DATABASE": "off",
            "KONG_DECLARATIVE_CONFIG": "/home/kong/kong.yml",
            "KONG_DNS_ORDER": "LAST,A,CNAME",
            "KONG_PLUGINS": "request-transformer,cors",
            // The data API's own address, which the web app and the agent
            // computer use. The browser reaches it through the front door.
            "KONG_PROXY_LISTEN": "0.0.0.0:\(Ports.dataAPI)",
            // The front door listens on its own port (Ports.web) beside it.
            "KONG_NGINX_HTTP_INCLUDE": "/home/kong/front-door.conf",
            "KONG_ADMIN_LISTEN": "off",
            "KONG_NGINX_PROXY_PROXY_BUFFER_SIZE": "160k",
            "KONG_NGINX_PROXY_PROXY_BUFFERS": "64 160k",
            "KONG_NGINX_WORKER_PROCESSES": "1",
        ]
        var sockets: [SocketSpec]?
        if let remote {
            // Where `require("remote_entrance")` finds it.
            environment["KONG_LUA_PACKAGE_PATH"] = "\(FrontDoor.folder)/?.lua"
            // Kong runs as its own user (uid 100), not root: it needs write
            // access to connect. Only this container has the socket, and
            // every question carries the secret.
            sockets = [SocketSpec(host: remote.socket, guest: RemoteEntrance.guestSocket, mode: 0o666)]
        }
        let files = FrontDoor.files(
            sources, enterSecret: enterSecret,
            remote: remote.map { FrontDoor.Remote(secret: $0.secret, guestSocket: RemoteEntrance.guestSocket) })
        return ContainerSpec(
            name: "gateway",
            image: "public.ecr.aws/supabase/kong:2.8.1",
            arguments: ["sh", "-c", FrontDoor.startScript(files)],
            environment: environment,
            disks: nil,
            memoryMb: 512,
            rootGb: nil,
            sockets: sockets
        )
    }

    static let computer = "computer"
    static let web = "web"

    /// The agent computer's folder: where its disk is mounted. Agent OS Cloud
    /// still mounts the volume at /home/mastra; the image keeps that path as a
    /// link to this one, for what chats and tools wrote out in full
    /// (apps/mastra-runtime/src/root-move.ts).
    static let computerHome = "/home/agentos"

    /// The agent computer and the web app, set up to find each other and the
    /// data stack at 127.0.0.1, as `local/up.sh` sets them up for Docker.
    /// `computerMemoryMb` is the agent computer's share of the VM (Sizing.swift).
    static func app(
        secrets: Secrets, bridgeSocket: String, bridgeSecret: String, enterSecret: String, computerMemoryMb: Int = 4096
    ) -> [ContainerSpec] {
        let webAddress = "http://127.0.0.1:\(Ports.web)"
        let dataAddress = "http://127.0.0.1:\(Ports.dataAPI)"
        let computerSpec = ContainerSpec(
            name: computer,
            image: "docker.io/library/agent-os-runtime:local",
            arguments: nil,
            environment: [
                "TENANT_ID": secrets.tenantId,
                "FUNFO_GATEWAY_SECRET": secrets.runtimeSecret,
                "MASTRA_ENCRYPTION_KEY": secrets.runtimeEncryptionKey,
                "MASTRA_SANDBOX_ISOLATION": "bwrap",
                // Tells the agents they are on a person's own computer, not in
                // Agent OS Cloud (apps/mastra-runtime/src/edition.ts).
                "AGENT_OS_EDITION": "local",
                "APP_URL": webAddress,
                "FUNFO_AUDIT_INGEST_URL": "\(webAddress)/api/audit/runtime-events",
                "RUNTIME_PUBLIC_URL": "http://127.0.0.1:\(Ports.agentComputerOnMac)",
                "MASTRA_ROOT": computerHome,
                "LARK_CONFIG_HOME": "\(computerHome)/.config/lark",
            ],
            // The same disk as before 0.366.0, only mounted at the new path.
            disks: [DiskSpec(name: "home", path: computerHome, sizeGb: 256)],
            memoryMb: computerMemoryMb,
            rootGb: 16,
            sockets: nil,
            freshTmp: true
        )
        let webSpec = ContainerSpec(
            name: web,
            image: "docker.io/library/agent-os-web:local",
            arguments: nil,
            environment: [
                // Behind the front door, which has the page's own address.
                "PORT": "\(Ports.webApp)",
                "RUNTIME_VM_PROVIDER": "local",
                "LOCAL_RUNTIME_TENANT_ID": secrets.tenantId,
                "LOCAL_RUNTIME_SECRET": secrets.runtimeSecret,
                "LOCAL_RUNTIME_URL": "http://127.0.0.1:\(Ports.agentComputer)",
                // Where the browser on the Mac reached the agent computer's
                // sockets before the front door carried them. Only a web image
                // built before it reads this (src/lib/runtime/browser-address.ts).
                "LOCAL_RUNTIME_BROWSER_URL": "http://127.0.0.1:\(Ports.agentComputerOnMac)",
                // The Mac outside the VM: the agent computer's shell, and the coding tools.
                "LOCAL_HOST_BRIDGE_SOCKET": Bridge.guestSocket,
                "LOCAL_HOST_BRIDGE_SECRET": bridgeSecret,
                // What the front door sends with a request from the Mac: only
                // such a request signs the owner in (/api/local/enter). The
                // agent computer is not given it.
                "LOCAL_ENTER_SECRET": enterSecret,
                "APP_URL": webAddress,
                "NEXT_PUBLIC_SUPABASE_URL": dataAddress,
                "NEXT_PUBLIC_SUPABASE_ANON_KEY": secrets.anonKey,
                "SUPABASE_SERVICE_ROLE_KEY": secrets.serviceKey,
                "MIGRATE_DATABASE_URL": "postgresql://postgres:\(secrets.dbPassword)@127.0.0.1:\(Ports.database)/postgres",
                "STORAGE_S3_ENDPOINT": "\(dataAddress)/storage/v1/s3",
                "STORAGE_S3_REGION": "local",
                "R2_ACCOUNT_ID": "local",
                "R2_ACCESS_KEY_ID": secrets.s3KeyId,
                "R2_SECRET_ACCESS_KEY": secrets.s3KeySecret,
                "R2_BUCKET": bucket,
                "FUNFO_SECRET_ENCRYPTION_KEY": secrets.appEncryptionKey,
                // Where files are shared free: the cloud the Mac app's window
                // shows (it hands this tool its address), else the web app's own.
                "AGENT_OS_CLOUD_URL": ProcessInfo.processInfo.environment["AGENT_OS_CLOUD_URL"] ?? "",
                "RUNTIME_GATEWAY_SECRET": secrets.runtimeGatewaySecret,
                "CRON_SECRET": secrets.cronSecret,
                // Settings the app still insists on but a local edition does not use.
                "OPENAI_API_KEY": "not-set-in-the-local-edition",
            ],
            disks: nil,
            memoryMb: 2048,
            rootGb: 8,
            sockets: [SocketSpec(host: bridgeSocket, guest: Bridge.guestSocket)]
        )
        return [webSpec, computerSpec]
    }

    /// The one private bucket every file goes in.
    static let bucket = "agent-os-local"

    private static func resource(_ name: String) throws -> Data {
        guard let url = Bundle.module.url(forResource: "Resources/\(name)", withExtension: nil) else {
            throw VMError("missing resource \(name)")
        }
        return try Data(contentsOf: url)
    }
}

/// The ports the stack uses, inside the VM and on the Mac alike, so one
/// address means the same thing in the browser and in a container. They differ
/// from the Docker edition's (3100, 55321, 8181), so both can run on one Mac.
enum Ports {
    /// The address the page is opened on: the front door, in the gateway's
    /// container, which sends each request to the web app, the data API or the
    /// agent computer (Resources/front-door.conf). The one port a browser needs.
    static let web = 3110
    /// The web app itself, inside the VM only, behind the front door.
    static let webApp = 3111
    static let dataAPI = 55331
    static let database = 5432
    /// The agent computer listens here in the VM...
    static let agentComputer = 8080
    /// ...and is reached here from the Mac.
    static let agentComputerOnMac = 8190
    /// The remote entrance: the front door again, for a browser on another
    /// device that comes through this Mac's tunnel, and only once this Mac
    /// has approved it (RemoteAccess.swift). Inside the VM only: the tunnel
    /// reaches it at the VM's own address.
    static let remoteEntrance = 3120
}

/// Where the remote entrance asks this tool about a browser: a socket shared
/// into the gateway's container and no other, with a secret made at each
/// start that only the gateway's check holds (remote_entrance.lua).
struct RemoteEntrance: Sendable {
    static let guestSocket = "/run/agent-os-remote.sock"
    let socket: String
    let secret: String

    static func make() -> RemoteEntrance {
        RemoteEntrance(
            socket: URL(fileURLWithPath: NSTemporaryDirectory())
                .appendingPathComponent("agent-os-remote-\(ProcessInfo.processInfo.processIdentifier).sock").path,
            secret: randomHex(32))
    }
}
