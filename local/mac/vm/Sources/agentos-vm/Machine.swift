import Containerization
import ContainerizationEXT4
import ContainerizationError
import ContainerizationExtras
import ContainerizationOCI
import ContainerizationOS
import Foundation
import SystemPackage

/// Where one VM keeps everything, on the Mac:
///
///   vmlinux           the Linux kernel
///   secrets.json      this machine's secrets
///   size.json         the VM's size, when the person picked one (Sizing.swift)
///   remote-access.json using this Mac from other devices: its address, its
///                     tunnel's key and the browsers it approved (RemoteAccess.swift)
///   tools/            programs fetched when first needed: the tunnel's (RemoteTunnel.swift)
///   release.json      which release is installed: its version and its images
///   list.json         that release's own list, as it was downloaded
///   blobs/            a release's files, kept: the next release shares most
///                     of them, so an update fetches only what changed
///   store/            images as loaded, the VM's own start-up disk, and the
///                     disk of the container that checks the data disks
///   oci/<name>/       an image waiting to be loaded, then removed: put
///                     together from a release, or exported from Docker (development)
///   rootfs/<name>.ext4  an image unpacked onto a disk, one per container
///   data/<name>.ext4  disks that outlive a container: database, files, home
///                     (`<name>.ext4.before-journal` beside one: Disks.swift)
///   logs/<name>.log   what each container prints, and `disks.log`: what the
///                     check of the data disks found at each start
///   update/           a newer release being fetched and made ready (Update.swift)
///   previous/         the last release's disks, while an update is being tried
struct Home: Sendable {
    let root: URL
    var kernel: URL { root.appendingPathComponent("vmlinux") }
    var secrets: URL { root.appendingPathComponent("secrets.json") }
    var size: URL { root.appendingPathComponent("size.json") }
    var remoteAccess: URL { root.appendingPathComponent("remote-access.json") }
    /// Step 2's trial (a password), no longer read: said once at start if it is there.
    var remoteTrial: URL { root.appendingPathComponent("remote-trial.json") }
    var store: URL { root.appendingPathComponent("store") }
    var exports: URL { root.appendingPathComponent("oci") }
    var blobs: URL { root.appendingPathComponent("blobs") }
    var installedRelease: URL { root.appendingPathComponent("release.json") }
    var installedList: URL { root.appendingPathComponent("list.json") }
    var update: URL { root.appendingPathComponent("update") }
    var previous: URL { root.appendingPathComponent("previous") }
    /// The disk the VM itself starts from, made once from its start-up image.
    var startUpDisk: URL { store.appendingPathComponent("initfs.ext4") }
    /// The disk of the container that checks the data disks (Disks.swift).
    var diskCheckRoot: URL { store.appendingPathComponent("disk-check.ext4") }
    var rootfs: URL { root.appendingPathComponent("rootfs") }
    var data: URL { root.appendingPathComponent("data") }
    var logs: URL { root.appendingPathComponent("logs") }
    /// Where the running tool says how to reach its bridge (`agentos-vm exec`).
    var bridgeInfo: URL { root.appendingPathComponent("bridge.json") }

    func prepare() throws {
        for dir in [store, rootfs, data, logs] {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
    }
}

/// Appends what a container prints to its log file.
final class LogWriter: Writer, @unchecked Sendable {
    private let handle: FileHandle
    init(_ url: URL) throws {
        if !FileManager.default.fileExists(atPath: url.path) {
            FileManager.default.createFile(atPath: url.path, contents: nil)
        }
        handle = try FileHandle(forWritingTo: url)
        try handle.seekToEnd()
    }
    func write(_ data: Data) throws { try handle.write(contentsOf: data) }
    func close() throws { try handle.close() }
}

/// Hands a command its whole input at once, then ends it.
struct OnceReader: ReaderStream {
    let data: Data
    func stream() -> AsyncStream<Data> {
        AsyncStream { continuation in
            if !data.isEmpty { continuation.yield(data) }
            continuation.finish()
        }
    }
}

/// Collects what a short command prints.
final class TextWriter: Writer, @unchecked Sendable {
    private let lock = NSLock()
    private var data = Data()
    func write(_ chunk: Data) throws { lock.withLock { data.append(chunk) } }
    func close() throws {}
    var text: String { lock.withLock { String(decoding: data, as: UTF8.self) } }
}

/// The stack as one VM: every container shares its network, so they reach each
/// other at 127.0.0.1, and the Mac reaches all of them at one address.
final class Machine: @unchecked Sendable {
    static let initImage = "ghcr.io/apple/containerization/vminit:0.54.0"
    static let podID = "agent-os"

    let home: Home
    let pod: LinuxPod
    /// The VM's address on the Mac's private network.
    let address: String
    /// The Mac's own address on that network, as the VM sees it.
    let gateway: String
    private var network: VmnetNetwork
    /// Each container's environment, for commands run in it later.
    private var environments: [String: [String]] = [:]
    /// The disks that outlive a container, checked before each start (Disks.swift).
    private(set) var dataDisks: [DataDisk] = []
    private(set) var hasDiskChecker = false

    /// Get every image and disk ready and describe the VM. Nothing runs yet.
    init(home: Home, cpus: Int, memoryGb: Int, containers: [ContainerSpec]) async throws {
        self.home = home
        try home.prepare()
        guard FileManager.default.fileExists(atPath: home.kernel.path) else {
            throw VMError("no Linux kernel at \(home.kernel.path)")
        }
        let store = try ImageStore(path: home.store)

        let initPath = home.startUpDisk
        let initfs: Containerization.Mount
        if FileManager.default.fileExists(atPath: initPath.path) {
            initfs = .block(format: "ext4", source: initPath.path, destination: "/", options: ["ro"])
        } else {
            say("Getting the VM's start-up image")
            // A release brings it as one more image; without one it comes
            // from its own registry.
            let export = home.exports.appendingPathComponent(Release.startUpImage)
            if FileManager.default.fileExists(atPath: export.appendingPathComponent("index.json").path) {
                if let loaded = try await store.load(from: export).first, loaded.reference != Self.initImage {
                    _ = try await store.tag(existing: loaded.reference, new: Self.initImage)
                }
                try? FileManager.default.removeItem(at: export)
            }
            initfs = try await store.getInitImage(reference: Self.initImage).initBlock(at: initPath, for: .linuxArm)
        }
        let vmm = VZVirtualMachineManager(
            kernel: Kernel(path: home.kernel, platform: .linuxArm),
            initialFilesystem: initfs,
            rosetta: false,
            nestedVirtualization: false
        )

        var network = try VmnetNetwork()
        guard let interface = try network.createInterface(Self.podID), let gateway = interface.ipv4Gateway else {
            throw VMError("the Mac did not give the VM a network address")
        }
        self.network = network
        self.address = "\(interface.ipv4Address)".split(separator: "/").first.map(String.init) ?? ""
        self.gateway = gateway.description
        // The front door tells the Mac's connections from those made inside
        // the VM by these two addresses, and its files could not name them
        // before now (FrontDoor.swift). Without them it would sign nobody in.
        guard let addresses = FrontDoor.Network(mac: self.gateway, vm: self.address) else {
            throw VMError("the VM's network has no addresses the front door can tell the Mac by (the Mac's: \(self.gateway), the VM's: \(self.address))")
        }

        let bootLog = home.logs.appendingPathComponent("boot.log")
        self.pod = try LinuxPod(
            Self.podID, vmm: vmm, vm: VMResources(cpus: cpus, memoryInBytes: UInt64(memoryGb).gib())
        ) { config in
            config.interfaces = [interface]
            config.dns = DNS(nameservers: [gateway.description])
            config.hosts = Hosts(entries: [.localHostIPV4(), .localHostIPV6()])
            config.bootLog = .file(path: bootLog, append: false)
        }

        for spec in containers {
            let (rootfs, imageConfig) = try await Self.prepare(spec, store: store, home: home)
            var mounts: [Containerization.Mount] = []
            for disk in spec.disks ?? [] {
                let (mount, needsJournal) = try Self.dataDisk(disk, home: home)
                mounts.append(mount)
                dataDisks.append(DataDisk(name: disk.name, container: spec.name, path: disk.path, needsJournal: needsJournal))
            }
            let out = try LogWriter(home.logs.appendingPathComponent("\(spec.name).log"))
            let memory = UInt64(spec.memoryMb ?? 1024).mib()
            let diskMounts = mounts
            // The image's environment, with ours winning for the same name.
            let ours = Set(spec.environment.keys)
            var environment = imageConfig.map { LinuxProcessConfiguration(from: $0).environmentVariables } ?? []
            environment.removeAll { ours.contains(String($0.split(separator: "=", maxSplits: 1).first ?? "")) }
            environment += spec.environment.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }
            environments[spec.name] = environment
            let processEnvironment = environment
            // Always with a mode. Without one, the VM's agent (vminitd of
            // Containerization 0.54.0) reads the unset field as 0 and makes
            // the socket with no permissions at all: only root gets past
            // that, and the gateway's Kong (uid 100) got "Permission denied"
            // on the remote entrance's socket, so "Ask my Mac" said the Mac
            // was not answering.
            let sockets = (spec.sockets ?? []).map {
                UnixSocketConfiguration(
                    source: URL(fileURLWithPath: $0.host), destination: URL(fileURLWithPath: $0.guest),
                    permissions: FilePermissions(rawValue: CModeT($0.mode ?? 0o600)), direction: .into)
            }
            try await pod.addContainer(spec.name, rootfs: rootfs) { config in
                if let imageConfig { config.process = .init(from: imageConfig) }
                if let arguments = spec.arguments { config.process.arguments = arguments.map(addresses.fill) }
                if spec.freshTmp == true {
                    // Then the container's own command, unchanged.
                    config.process.arguments = ["sh", "-c", #"find /tmp -mindepth 1 -delete 2>/dev/null; exec "$@""#, "sh"]
                        + config.process.arguments
                }
                config.process.environmentVariables = processEnvironment
                config.process.stdout = out
                config.process.stderr = out
                config.cpus = cpus
                config.memoryInBytes = memory
                config.mounts += diskMounts
                config.sockets = sockets
            }
        }
        // The check of the data disks runs the agent computer's programs.
        if !dataDisks.isEmpty, containers.contains(where: { $0.name == Stack.computer }) {
            do {
                try await addDiskChecker(cpus: cpus)
                hasDiskChecker = true
            } catch {
                say("The disks will not be checked at this start: \(error)")
            }
        }
        // Every image is unpacked onto its disk now, and its settings are saved
        // next to it, so the compressed copies in the store are not needed to
        // run. They were 4.8 GB on 2026-11-15, more than the database, the web
        // app and the file store unpacked together.
        await Self.dropImageCopies(store)
    }

    /// The unpacked disk and the image settings for a container. Uses what an
    /// earlier start saved, so the image itself is only needed when it changes:
    /// a new export in `oci/<name>`, or nothing saved yet.
    private static func prepare(
        _ spec: ContainerSpec, store: ImageStore, home: Home
    ) async throws -> (Containerization.Mount, ImageConfig?) {
        let disk = home.rootfs.appendingPathComponent("\(spec.name).ext4")
        let marker = home.rootfs.appendingPathComponent("\(spec.name).image")
        let saved = home.rootfs.appendingPathComponent("\(spec.name).config.json")
        let newExport = FileManager.default.fileExists(
            atPath: home.exports.appendingPathComponent(spec.name).appendingPathComponent("index.json").path)
        let have = [disk, marker, saved].allSatisfy { FileManager.default.fileExists(atPath: $0.path) }
        if !newExport, have, let data = try? Data(contentsOf: saved),
           let settings = try? JSONDecoder().decode(ContainerizationOCI.Image.self, from: data) {
            return (.block(format: "ext4", source: disk.path, destination: "/", options: Disks.mountOptions(for: disk)), settings.config)
        }
        let image = try await Self.image(spec, store: store, home: home)
        let rootfs = try await Self.rootfs(spec, image: image, home: home)
        let settings = try await image.config(for: .current)
        try JSONEncoder().encode(settings).write(to: saved, options: .atomic)
        return (rootfs, settings.config)
    }

    /// Removes every image from the store and the blobs only they used. The
    /// VM's own start-up disk (`initfs.ext4`) is a file of its own and stays.
    /// A failure only leaves the copies in place.
    private static func dropImageCopies(_ store: ImageStore) async {
        do {
            for image in try await store.list() {
                try await store.delete(reference: image.reference)
            }
            let (_, freed) = try await store.cleanUpOrphanedBlobs()
            if freed > 0 { say("Removed the image copies the VM no longer needs (\(freed / 1_048_576) MB)") }
        } catch {
            say("Could not remove the image copies: \(error)")
        }
    }

    /// The image for a container. A Docker export in `oci/<name>` wins and is
    /// loaded once (development: it is how a newly built image gets in), then
    /// removed; otherwise the image already in the store; otherwise its registry.
    private static func image(_ spec: ContainerSpec, store: ImageStore, home: Home) async throws -> Containerization.Image {
        let export = home.exports.appendingPathComponent(spec.name)
        if FileManager.default.fileExists(atPath: export.appendingPathComponent("index.json").path) {
            say("Loading the \(spec.name) image")
            let loaded = try await store.load(from: export)
            guard var image = loaded.first else { throw VMError("no image in \(export.path)") }
            // An export keeps Docker's own spelling of the name; file it under ours.
            if image.reference != spec.image { image = try await store.tag(existing: image.reference, new: spec.image) }
            try? FileManager.default.removeItem(at: export)
            return image
        }
        if let found = try await store.getOrNil(reference: spec.image) { return found }
        say("Downloading \(spec.image)")
        return try await store.pull(reference: spec.image)
    }

    /// The image unpacked onto a disk file. Kept between starts, and made
    /// again when the image changes, or when the disk was made before disks
    /// had journals (Disks.swift): the same image is then unpacked once more,
    /// onto a disk with one. This is only reached with the image at hand (a
    /// new export, or parts missing), so a disk without a journal and with no
    /// image to make it from is used as it is.
    private static func rootfs(_ spec: ContainerSpec, image: Containerization.Image, home: Home) async throws -> Containerization.Mount {
        let disk = home.rootfs.appendingPathComponent("\(spec.name).ext4")
        let marker = home.rootfs.appendingPathComponent("\(spec.name).image")
        let current = try? String(contentsOf: marker, encoding: .utf8)
        // No disk at all also answers "no journal".
        if current != image.digest || Disks.hasJournal(disk) != true {
            try? FileManager.default.removeItem(at: disk)
            say("Unpacking the \(spec.name) image")
            let unpacker = EXT4Unpacker(capacityInBytes: UInt64(spec.rootGb ?? 8).gib(), journal: Disks.imageJournal)
            _ = try await unpacker.unpack(image, for: .current, at: disk)
            try image.digest.write(to: marker, atomically: true, encoding: .utf8)
        }
        return .block(format: "ext4", source: disk.path, destination: "/", options: Disks.mountOptions(for: disk))
    }

    /// One image from a folder (`exports/<name>`), unpacked into `folder` the
    /// way a start leaves it in `rootfs/`: the disk, the image's name for
    /// itself, and its settings. For an update, which makes the next release's
    /// disks beside the ones in use. The folder with the image is removed.
    static func unpack(
        _ spec: ContainerSpec, from exports: URL, store: ImageStore, into folder: URL
    ) async throws {
        let export = exports.appendingPathComponent(spec.name)
        let loaded = try await store.load(from: export)
        guard let image = loaded.first else { throw VMError("no image in \(export.path)") }
        try? FileManager.default.removeItem(at: export)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let disk = folder.appendingPathComponent("\(spec.name).ext4")
        try? FileManager.default.removeItem(at: disk)
        let unpacker = EXT4Unpacker(capacityInBytes: UInt64(spec.rootGb ?? 8).gib(), journal: Disks.imageJournal)
        _ = try await unpacker.unpack(image, for: .current, at: disk)
        let settings = try await image.config(for: .current)
        try JSONEncoder().encode(settings).write(to: folder.appendingPathComponent("\(spec.name).config.json"), options: .atomic)
        try image.digest.write(to: folder.appendingPathComponent("\(spec.name).image"), atomically: true, encoding: .utf8)
        try? await store.delete(reference: image.reference)
    }

    /// A disk that outlives the container. Made empty the first time, with a
    /// journal (Disks.swift). One made before disks had journals gets its
    /// journal from the check that runs before it is used: the second answer
    /// says so, and a copy of the disk as it is now is kept until a start
    /// has worked with the journal in place.
    private static func dataDisk(_ spec: DiskSpec, home: Home) throws -> (Containerization.Mount, needsJournal: Bool) {
        let disk = home.data.appendingPathComponent("\(spec.name).ext4")
        var needsJournal = false
        if !FileManager.default.fileExists(atPath: disk.path) {
            say("Making the \(spec.name) disk")
            let filesystem = try EXT4.Formatter(
                FilePath(disk.path), minDiskSize: UInt64(spec.sizeGb).gib(), journal: Disks.dataJournal)
            try filesystem.close()
        } else if Disks.hasJournal(disk) == false {
            needsJournal = true
            if !Disks.keepCopy(of: disk) {
                say("No copy of the \(spec.name) disk could be kept while it gets its journal")
            }
        }
        return (.block(format: "ext4", source: disk.path, destination: spec.path, options: Disks.mountOptions(for: disk)), needsJournal)
    }

    /// Start the VM. Containers are set up but not running.
    func boot() async throws {
        try await pod.create()
    }

    func start(_ name: String) async throws {
        try await pod.startContainer(name)
    }

    /// The exit code of a container that has ended, waiting up to `seconds`
    /// for it to. Nil while it is still running.
    func ended(_ name: String, within seconds: Int64) async -> Int32? {
        (try? await pod.waitContainer(name, timeoutInSeconds: seconds))?.exitCode
    }

    /// Run a short command in a running container and return its exit code and output.
    func run(_ container: String, _ arguments: [String], environment: [String] = [], timeout: Int64 = 120) async throws -> (code: Int32, output: String) {
        let out = TextWriter()
        let id = "x\(UUID().uuidString.prefix(8).lowercased())"
        let process = try await pod.execInContainer(container, processID: id) { config in
            config.arguments = arguments
            config.environmentVariables += environment
            config.stdout = out
            config.stderr = out
        }
        try await process.start()
        let status = try await process.wait(timeoutInSeconds: timeout)
        try? await process.delete()
        return (status.exitCode, out.text)
    }

    /// Run a command as root in a running container, with the container's own
    /// environment, optional input on its stdin, and its two outputs apart.
    func exec(_ container: String, _ arguments: [String], input: Data?, timeout: Int64) async throws -> (code: Int32, stdout: String, stderr: String) {
        let out = TextWriter(), err = TextWriter()
        let id = "x\(UUID().uuidString.prefix(8).lowercased())"
        let environment = (environments[container] ?? []) + ["HOME=/root"]
        let process = try await pod.execInContainer(container, processID: id) { config in
            config.arguments = arguments
            config.environmentVariables = environment
            config.stdout = out
            config.stderr = err
            if let input { config.stdin = OnceReader(data: input) }
        }
        try await process.start()
        do {
            let status = try await process.wait(timeoutInSeconds: timeout)
            try? await process.delete()
            return (status.exitCode, out.text, err.text)
        } catch {
            try? await process.kill(.kill)
            try? await process.delete()
            throw VMError("the command did not finish in \(timeout) s")
        }
    }

    /// Shut down in order, so nothing is cut off mid-write: the agent computer
    /// and the web app are asked to finish, then the database, with no clients
    /// left, closes its files. Stopping the VM alone would cut all of them off
    /// at once, and the database would have to recover on the next start.
    func stop() async {
        for name in [Stack.computer, Stack.web] {
            try? await pod.killContainer(name, signal: .term)
            _ = try? await pod.waitContainer(name, timeoutInSeconds: 10)
        }
        // Postgres's own "fast shutdown": finish what is being written, then exit.
        let closeDatabase = """
            pid=$(head -1 /var/lib/postgresql/data/postmaster.pid 2>/dev/null) || exit 0
            kill -INT "$pid" 2>/dev/null || exit 0
            for i in $(seq 1 150); do kill -0 "$pid" 2>/dev/null || exit 0; sleep 0.2; done
            exit 1
            """
        _ = try? await run("db", ["sh", "-c", closeDatabase], timeout: 40)
        try? await pod.stop()
        try? network.releaseInterface(Self.podID)
    }
}

/// Progress, one line at a time, for whoever started this tool: the Mac app
/// reads it, a terminal shows it. When nobody is reading any more (the app
/// was killed and this tool lives on), the line is dropped. A tool that ended
/// here would cut the VM off in the middle of a stop, with the database's
/// files open. `up` also ignores SIGPIPE, which would end it before this
/// write could fail (Main.swift).
func say(_ message: String) {
    try? FileHandle.standardError.write(contentsOf: Data("\(message)\n".utf8))
}
