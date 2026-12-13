import Containerization
import Darwin
import Foundation

// Updating: moving a Mac from the release it runs to a newer one.
//
// A release is the whole of Agent OS for a Mac: the web app, the agent
// computer, the data stack and the kernel, built from one commit and tried
// together. So "the latest version" here is a release, not an image, and a
// Mac moves from one release to the next in one step:
//
//   1. Look. At a start and every three hours, `Updater` reads the release
//      list at the address the app was built with. A list is only used when
//      it is signed with our key (ReleaseKey.swift) and has a higher build
//      number than the release this Mac runs.
//   2. Fetch. Only the files this Mac does not have: `blobs/` keeps every
//      file of the installed release, and a new release shares most of them.
//   3. Make ready. Each image that changed is unpacked onto a new disk in
//      `update/rootfs/`, beside the disks in use. The app keeps running.
//   4. Ask. The web app shows a button once `update/ready.json` exists. The
//      person presses it (POST /update/apply on the bridge). Changing the
//      version stays their choice: nothing is swapped at a start by itself.
//   5. Swap. This process stops the VM cleanly and starts itself again. The
//      new start (`UpdateApply.begin`) moves the old disks to `previous/`,
//      takes a copy of every data disk there too, and puts the new disks in
//      place. Then it starts as usual; the web app brings the database up to
//      its version as it always does.
//   6. Confirm, or go back. When the web app and the agent computer answer,
//      `commit` writes down the new release and removes `previous/`. When
//      they do not, `rollback` puts the old disks and the data disks back,
//      and the old release starts. A start that was cut off in between is
//      taken back the same way at the next start.
//
// The VM's own start-up image is not part of this: it belongs to the tool that
// reads it, so it changes with the Mac app, not with a release.

// MARK: What is installed

/// Which release this folder runs. Written when a release is installed.
struct Installed: Codable, Sendable {
    var version: String
    var build: Int64?
    var from: String?
    /// Each image's own name for itself, as its release gave it.
    var images: [String: String]
    /// The kernel's hash.
    var kernel: String?
    var updatedAt: String?

    init(version: String) {
        self.version = version
        self.images = [:]
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decode(String.self, forKey: .version)
        build = try container.decodeIfPresent(Int64.self, forKey: .build)
        from = try container.decodeIfPresent(String.self, forKey: .from)
        images = try container.decodeIfPresent([String: String].self, forKey: .images) ?? [:]
        kernel = try container.decodeIfPresent(String.self, forKey: .kernel)
        updatedAt = try container.decodeIfPresent(String.self, forKey: .updatedAt)
    }

    static func read(_ home: Home) -> Installed? {
        guard let data = try? Data(contentsOf: home.installedRelease) else { return nil }
        return try? JSONDecoder().decode(Installed.self, from: data)
    }

    func write(_ home: Home) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .prettyPrinted]
        try? encoder.encode(self).write(to: home.installedRelease, options: .atomic)
    }

    /// The image a container runs: what its release called it, or, in a folder
    /// filled before that was written down, what the VM recorded on unpacking.
    static func digest(of name: String, home: Home, _ installed: Installed?) -> String? {
        if let known = installed?.images[name] { return known }
        let marker = home.rootfs.appendingPathComponent("\(name).image")
        return (try? String(contentsOf: marker, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: What the web app is told

/// The answer to GET /update on the bridge (`src/lib/local/update.ts` reads it).
struct UpdateStatus: Encodable, Sendable {
    enum Phase: String, Codable, Sendable {
        /// Nothing newer is known.
        case idle
        case checking
        /// A newer release exists and nothing has been fetched yet.
        case available
        case downloading
        /// Unpacking the new images beside the ones in use.
        case preparing
        /// One press away: only the restart is left.
        case ready
        /// Restarting into the new release.
        case applying
        case failed
    }

    struct Version: Encodable, Sendable {
        var version: String?
        var build: Int64?
    }

    struct Latest: Encodable, Sendable {
        var version: String
        var build: Int64?
        /// What is still to download.
        var bytes: Int64
        var notes: [Release.Note]
    }

    struct Progress: Encodable, Sendable {
        var done: Int64
        var total: Int64
    }

    var phase: Phase
    var installed: Version
    var latest: Latest?
    var progress: Progress?
    /// Fetch and make ready without being asked. The restart is always asked for.
    var automatic: Bool
    var checkedAt: String?
    var error: String?
    /// The newer release needs a newer Mac app than this one.
    var needsApp: Bool
    /// The person pressed the button before the release was ready: restart as soon as it is.
    var applyRequested: Bool
    /// With `failed`: the person has to know (a release that was taken back,
    /// a failure after they pressed the button, a full disk). Without it the
    /// failure mends itself at the next look: the Mac was offline.
    var attention: Bool
    /// How the last update went, until the next one.
    var last: UpdateApply.Result?
}

// MARK: Looking, fetching, making ready

/// Runs inside `agentos-vm up`, beside the VM.
actor Updater {
    struct Settings: Codable, Sendable {
        var automatic = true
        /// A release that was tried and taken back. It is not fetched again
        /// until the person asks.
        var failedBuild: Int64?
    }

    private let home: Home
    /// The release list's address, or a folder.
    private let source: String
    /// A release packed in the app: files that are already on this Mac.
    private let packed: URL?
    private let key: Data?
    private let appVersion: String?
    private let containers: [ContainerSpec]
    /// Stops the VM and starts this process again.
    private let restart: @Sendable () -> Void

    private var phase: UpdateStatus.Phase = .idle
    private var latest: UpdateStatus.Latest?
    private var progress: UpdateStatus.Progress?
    private var error: String?
    private var checkedAt: Date?
    private var needsApp = false
    private var applyRequested = false
    private var attention = false
    private var settings: Settings
    private var release: Release?
    private var working = false

    init(
        home: Home, source: String, packed: URL?, key: Data?, appVersion: String?,
        containers: [ContainerSpec], restart: @escaping @Sendable () -> Void
    ) {
        self.home = home
        self.source = source
        self.packed = packed
        self.key = key
        self.appVersion = appVersion
        self.containers = containers
        self.restart = restart
        self.settings = UpdateFiles.readSettings(home)
        // A release that was just taken back: the person is told from the
        // first second, before this start has looked at the list again.
        if let last = UpdateApply.lastResult(home), last.kind == "rolledBack", settings.failedBuild == last.build {
            phase = .failed
            attention = true
            error = last.error
        }
    }

    func status() -> UpdateStatus {
        let installed = Installed.read(home)
        return UpdateStatus(
            phase: phase,
            installed: .init(version: installed?.version, build: installed?.build),
            latest: latest,
            progress: progress,
            automatic: settings.automatic,
            checkedAt: checkedAt.map(UpdateFiles.stamp),
            error: error,
            needsApp: needsApp,
            applyRequested: applyRequested,
            attention: attention,
            last: UpdateApply.lastResult(home)
        )
    }

    /// How often a running Mac looks for a release by itself. The same as the
    /// app's own look for a newer app (`SUScheduledCheckInterval`, build.sh),
    /// so the two halves of a release are found within the same few hours.
    static let lookEvery: Duration = .seconds(3 * 3600)

    /// Fetching or unpacking right now.
    func isBusy() -> Bool { working || phase == .checking }

    /// Look now, then every three hours (`lookEvery`). A Mac that is offline
    /// looks again later.
    func run() async {
        try? await Task.sleep(for: .seconds(15))
        while !Task.isCancelled {
            await check(manual: false)
            try? await Task.sleep(for: Self.lookEvery)
        }
    }

    /// Read the list and decide what, if anything, there is to do.
    /// `manual` is the person pressing "Check now": they are told when the
    /// list cannot be read, and a release that was taken back is offered again.
    /// `fetch` says whether a newer release is then fetched: nil leaves it to
    /// the person's setting, and `agentos-vm update` says yes or no itself.
    func check(manual: Bool, fetch: Bool? = nil) async {
        if [.checking, .downloading, .preparing, .applying].contains(phase) { return }
        let before = (phase, error, attention)
        phase = .checking
        do {
            let address = try Setup.address(of: source)
            let (release, data) = try await Setup.list(at: address, key: key)
            checkedAt = Date()
            if manual {
                // Asked for by the person: what went wrong before is theirs to
                // try again. Only once the list was read: a look that fails
                // leaves everything as it was.
                error = nil
                attention = false
                if settings.failedBuild != nil {
                    settings.failedBuild = nil
                    UpdateFiles.write(settings, home)
                }
            }
            decide(release, data, manual: manual)
        } catch {
            // Offline is the usual reason, and worth a word only to someone who asked.
            (phase, self.error, attention) = before
            if manual { self.error = "\(error)" }
        }
        if phase == .available, !needsApp, fetch ?? (settings.automatic || applyRequested) { startWork() }
    }

    private func decide(_ release: Release, _ data: Data, manual: Bool) {
        let installed = Installed.read(home)
        guard let build = release.build, build > (installed?.build ?? 0) else {
            // Nothing newer. Anything made ready before is for a release this Mac already passed.
            self.release = nil
            latest = nil
            needsApp = false
            UpdateFiles.discardPrepared(home)
            phase = .idle
            return
        }
        guard release.format == Release.format else {
            // Written for a newer app than this one: all it can say is that there is one.
            self.release = nil
            latest = .init(version: release.version, build: build, bytes: 0, notes: release.notes ?? [])
            needsApp = true
            phase = .available
            return
        }
        let plan = UpdatePlan(release, home: home, installed: installed, containers: containers)
        if plan.images.isEmpty, !plan.kernel {
            // The same images under a newer number: nothing to fetch. Write the number down.
            var now = installed ?? Installed(version: release.version)
            now.version = release.version
            now.build = build
            now.write(home)
            self.release = nil
            latest = nil
            phase = .idle
            return
        }
        self.release = release
        try? FileManager.default.createDirectory(at: home.update, withIntermediateDirectories: true)
        try? data.write(to: UpdateFiles.list(home), options: .atomic)
        needsApp = UpdateFiles.isOlder(appVersion, than: release.minApp)
        latest = .init(version: release.version, build: build, bytes: plan.missingBytes(home), notes: release.notes ?? [])

        if let ready = UpdateApply.Ready.read(home), ready.build == build, ready.isWhole(home) {
            phase = .ready
            return
        }
        // Made ready for a release that has since been replaced.
        UpdateFiles.discardPrepared(home)
        if settings.failedBuild == build, !manual {
            phase = .failed
            attention = true
            if error == nil { error = UpdateApply.lastResult(home)?.error }
            return
        }
        phase = .available
    }

    /// The person pressed the button. Restart now when the release is ready;
    /// otherwise fetch it, make it ready, and restart then.
    func requestApply() -> String? {
        switch phase {
        case .ready:
            applyRequested = true
            beginRestart()
        case .available where !needsApp, .failed where release != nil:
            applyRequested = true
            error = nil
            attention = false
            if settings.failedBuild != nil {
                settings.failedBuild = nil
                UpdateFiles.write(settings, home)
            }
            phase = .available
            startWork()
        case .downloading, .preparing:
            applyRequested = true
        case .applying:
            break
        default:
            return needsApp ? "This update needs a newer Agent OS app." : "There is no update to install."
        }
        return nil
    }

    func setAutomatic(_ on: Bool) {
        settings.automatic = on
        UpdateFiles.write(settings, home)
        if on, phase == .available, !needsApp { startWork() }
    }

    private func startWork() {
        guard !working, let release else { return }
        working = true
        Task { await self.fetchAndPrepare(release) }
    }

    private func fetchAndPrepare(_ release: Release) async {
        defer { working = false }
        do {
            let plan = UpdatePlan(release, home: home, installed: Installed.read(home), containers: containers)
            let missing = plan.missing(home)
            let bytes = missing.reduce(Int64(0)) { $0 + $1.bytes }
            try checkRoom(download: bytes, images: plan.images)

            phase = .downloading
            progress = .init(done: 0, total: bytes)
            try FileManager.default.createDirectory(at: home.blobs, withIntermediateDirectories: true)
            var sources: [URL] = []
            if let packed { sources.append(packed) }
            sources.append(try Setup.address(of: source).deletingLastPathComponent())
            let tally = Tally(total: bytes) { [weak self] done, total in await self?.downloaded(done, total) }
            try await Setup.fetchAll(Set(missing), from: sources, into: home.blobs, tally: tally)

            phase = .preparing
            progress = nil
            try await prepare(release, plan)

            phase = .ready
            error = nil
            latest?.bytes = 0
            say("Agent OS \(release.version) is ready to install")
            if applyRequested { beginRestart() }
        } catch {
            phase = .failed
            progress = nil
            // They asked and it did not happen, or the disk is full: say so.
            attention = applyRequested || error is NoRoom
            applyRequested = false
            self.error = "\(error)"
            say("The update could not be made ready: \(error)")
        }
    }

    private func downloaded(_ done: Int64, _ total: Int64) {
        if phase == .downloading { progress = .init(done: done, total: total) }
    }

    /// Each image that changed, unpacked onto a new disk beside the one in
    /// use. `ready.json` is written last: an update is only ever put in place whole.
    private func prepare(_ release: Release, _ plan: UpdatePlan) async throws {
        let files = FileManager.default
        let exports = home.update.appendingPathComponent("oci")
        let storePath = home.update.appendingPathComponent("store")
        let disks = UpdateFiles.disks(home)
        UpdateFiles.discardPrepared(home)
        for stale in [exports, storePath] { try? files.removeItem(at: stale) }
        try files.createDirectory(at: exports, withIntermediateDirectories: true)
        defer { for scratch in [exports, storePath] { try? files.removeItem(at: scratch) } }

        // A store of its own: the VM's is only read at a start, and is emptied then.
        let store = try ImageStore(path: storePath)
        for image in plan.images {
            guard let spec = containers.first(where: { $0.name == image.name }) else { continue }
            say("Making the \(image.name) image of Agent OS \(release.version) ready")
            try Setup.assemble(image, from: home.blobs, into: exports)
            try await Machine.unpack(spec, from: exports, store: store, into: disks)
        }
        if plan.kernel {
            let place = UpdateFiles.kernel(home)
            try? files.removeItem(at: place)
            try files.copyItem(at: home.blobs.appendingPathComponent(release.kernel.sha256), to: place)
        }
        let ready = UpdateApply.Ready(
            version: release.version,
            build: release.build ?? 0,
            images: Dictionary(uniqueKeysWithValues: plan.images.map { ($0.name, $0.digest) }),
            kernel: plan.kernel ? release.kernel.sha256 : nil,
            from: source
        )
        try ready.write(home)
    }

    private func beginRestart() {
        guard phase == .ready else { return }
        guard FileManager.default.createFile(atPath: UpdateFiles.applyMarker(home).path, contents: Data()) else {
            error = "Agent OS could not write in its own folder (\(home.update.path))."
            return
        }
        phase = .applying
        let restart = self.restart
        // A moment, so the answer reaches the web app before the web app goes away.
        Task {
            try? await Task.sleep(for: .seconds(1))
            restart()
        }
    }

    /// The new files, the new disks beside the old ones, and room to breathe.
    private func checkRoom(download: Int64, images: [Release.Image]) throws {
        let values = try? home.root.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        guard let free = values?.volumeAvailableCapacityForImportantUsage else { return }
        let unpacked = images.reduce(Int64(0)) { sum, image in
            sum + (image.unpackedBytes ?? image.blobs.reduce(Int64(0)) { $0 + $1.bytes } * 3)
        }
        let needed = download + unpacked + (1 << 30)
        if free < needed {
            throw NoRoom(description: "this Mac's disk has \(Setup.size(free)) free and the update needs about \(Setup.size(needed)). Free some space, then check for updates again.")
        }
    }

    struct NoRoom: Error, CustomStringConvertible {
        let description: String
    }
}

/// What a release changes on this Mac.
struct UpdatePlan: Sendable {
    /// The images whose contents differ from the ones installed.
    var images: [Release.Image]
    var kernel: Bool
    var blobs: Set<Release.Blob>

    init(_ release: Release, home: Home, installed: Installed?, containers: [ContainerSpec]) {
        let names = Set(containers.map(\.name))
        images = release.images.filter { image in
            names.contains(image.name) && image.digest != Installed.digest(of: image.name, home: home, installed)
        }
        kernel = (installed?.kernel ?? Setup.hash(of: home.kernel)) != release.kernel.sha256
        blobs = Set(images.flatMap(\.blobs))
        if kernel { blobs.insert(release.kernel) }
        // The new release's licence list comes with what it changes.
        if let notices = release.notices, !blobs.isEmpty { blobs.insert(notices) }
    }

    /// The files this Mac does not have yet.
    func missing(_ home: Home) -> [Release.Blob] {
        blobs.filter { Setup.fileSize(home.blobs.appendingPathComponent($0.sha256)) != $0.bytes }
    }

    func missingBytes(_ home: Home) -> Int64 {
        missing(home).reduce(Int64(0)) { $0 + $1.bytes }
    }
}

// MARK: The files of an update

enum UpdateFiles {
    static func settings(_ home: Home) -> URL { home.update.appendingPathComponent("settings.json") }
    /// The newer release's list, as it was downloaded.
    static func list(_ home: Home) -> URL { home.update.appendingPathComponent("list.json") }
    static func disks(_ home: Home) -> URL { home.update.appendingPathComponent("rootfs") }
    static func kernel(_ home: Home) -> URL { home.update.appendingPathComponent("vmlinux") }
    static func ready(_ home: Home) -> URL { home.update.appendingPathComponent("ready.json") }
    /// The person asked for the restart. Without it a start changes nothing.
    static func applyMarker(_ home: Home) -> URL { home.update.appendingPathComponent("apply") }
    static func last(_ home: Home) -> URL { home.update.appendingPathComponent("last.json") }
    static func journal(_ home: Home) -> URL { home.previous.appendingPathComponent("journal.json") }

    static func readSettings(_ home: Home) -> Updater.Settings {
        guard let data = try? Data(contentsOf: settings(home)),
              let settings = try? JSONDecoder().decode(Updater.Settings.self, from: data)
        else { return Updater.Settings() }
        return settings
    }

    static func write(_ settings: Updater.Settings, _ home: Home) {
        try? FileManager.default.createDirectory(at: home.update, withIntermediateDirectories: true)
        try? JSONEncoder().encode(settings).write(to: self.settings(home), options: .atomic)
    }

    /// Everything made ready for a release that will not be installed.
    static func discardPrepared(_ home: Home) {
        for url in [ready(home), applyMarker(home), disks(home), kernel(home)] {
            try? FileManager.default.removeItem(at: url)
        }
    }

    static func stamp(_ date: Date) -> String { ISO8601DateFormatter().string(from: date) }

    /// "0.331.0" is older than "0.332.0". Nothing to compare is not older.
    static func isOlder(_ version: String?, than minimum: String?) -> Bool {
        guard let version, let minimum, !minimum.isEmpty else { return false }
        func parts(_ text: String) -> [Int] { text.split(separator: ".").map { Int($0.prefix { $0.isNumber }) ?? 0 } }
        let (have, need) = (parts(version), parts(minimum))
        for index in 0..<max(have.count, need.count) {
            let (left, right) = (index < have.count ? have[index] : 0, index < need.count ? need[index] : 0)
            if left != right { return left < right }
        }
        return false
    }
}

// MARK: Swapping, confirming, going back

/// The part of an update that happens at a start, while nothing runs.
enum UpdateApply {
    /// A release made ready: which disks wait in `update/rootfs/`.
    struct Ready: Codable, Sendable {
        var version: String
        var build: Int64
        /// The images it replaces, and each one's name for itself.
        var images: [String: String]
        /// The new kernel's hash, when the kernel changes too.
        var kernel: String?
        var from: String

        static func read(_ home: Home) -> Ready? {
            guard let data = try? Data(contentsOf: UpdateFiles.ready(home)) else { return nil }
            return try? JSONDecoder().decode(Ready.self, from: data)
        }

        func write(_ home: Home) throws {
            try JSONEncoder().encode(self).write(to: UpdateFiles.ready(home), options: .atomic)
        }

        /// Every disk it names is there.
        func isWhole(_ home: Home) -> Bool {
            let files = FileManager.default
            let disks = UpdateFiles.disks(home)
            for name in images.keys {
                for part in parts where !files.fileExists(atPath: disks.appendingPathComponent("\(name).\(part)").path) {
                    return false
                }
            }
            return kernel == nil || files.fileExists(atPath: UpdateFiles.kernel(home).path)
        }
    }

    /// An update that is in place and not yet confirmed. While this file
    /// exists, `previous/` holds what to go back to.
    struct Journal: Codable, Sendable {
        var from: String?
        var to: Ready
        /// Images the old release had no disk for: going back removes theirs.
        var added: [String]
        var startedAt: String
    }

    /// How the last update went.
    struct Result: Codable, Sendable {
        /// `updated`, or `rolledBack`.
        var kind: String
        /// The release it was about.
        var version: String
        var build: Int64
        /// The release this Mac ran before.
        var from: String?
        var at: String
        var error: String?
    }

    /// What an unpacked image is: its disk, its name for itself, its settings.
    static let parts = ["ext4", "image", "config.json"]

    static func lastResult(_ home: Home) -> Result? {
        guard let data = try? Data(contentsOf: UpdateFiles.last(home)) else { return nil }
        return try? JSONDecoder().decode(Result.self, from: data)
    }

    /// At a start, before the VM is described and with nothing running.
    ///
    /// Puts a release that is ready and asked for in place, and returns it so
    /// the start can confirm it (`commit`) or undo it (`rollback`). An update
    /// that an earlier start put in place and never confirmed was cut off (the
    /// Mac lost power, the app was killed): it is undone first.
    static func begin(_ home: Home) throws -> Journal? {
        let files = FileManager.default
        if files.fileExists(atPath: UpdateFiles.journal(home).path) {
            rollback(home, reason: "Agent OS stopped before the update had finished starting.")
            return nil
        }
        // Left by a start that was cut off before it wrote its journal: nothing had moved yet.
        try? files.removeItem(at: home.previous)

        guard files.fileExists(atPath: UpdateFiles.applyMarker(home).path) else { return nil }
        try? files.removeItem(at: UpdateFiles.applyMarker(home))
        guard let ready = Ready.read(home), ready.isWhole(home) else { return nil }

        let oldDisks = home.previous.appendingPathComponent("rootfs")
        let oldData = home.previous.appendingPathComponent("data")
        try files.createDirectory(at: oldDisks, withIntermediateDirectories: true)
        try files.createDirectory(at: oldData, withIntermediateDirectories: true)

        // The data disks first, and only as copies: the database, the files and
        // the agent computer's home as they are right now, with nothing
        // running. If the new release does not start, these go back, so what
        // it changed on the way (the database's migrations) is undone with it.
        // On this Mac's disk a copy of this kind is instant and takes no room.
        for disk in dataDisks(home) {
            let copy = oldData.appendingPathComponent(disk.lastPathComponent)
            guard clonefile(disk.path, copy.path, 0) == 0 else {
                let reason = String(cString: strerror(errno))
                try? files.removeItem(at: home.previous)
                throw VMError("the update was not installed: Agent OS could not keep a copy of \(disk.lastPathComponent) to go back to (\(reason))")
            }
        }

        // From here on a failure is undone by `rollback`, which reads this.
        let added = ready.images.keys.sorted().filter {
            !files.fileExists(atPath: home.rootfs.appendingPathComponent("\($0).ext4").path)
        }
        let journal = Journal(
            from: Installed.read(home)?.version, to: ready, added: added, startedAt: UpdateFiles.stamp(Date()))
        try JSONEncoder().encode(journal).write(to: UpdateFiles.journal(home), options: .atomic)

        do {
            let newDisks = UpdateFiles.disks(home)
            for name in ready.images.keys.sorted() {
                for part in parts {
                    let file = "\(name).\(part)"
                    let inUse = home.rootfs.appendingPathComponent(file)
                    if files.fileExists(atPath: inUse.path) {
                        try files.moveItem(at: inUse, to: oldDisks.appendingPathComponent(file))
                    }
                    try files.moveItem(at: newDisks.appendingPathComponent(file), to: inUse)
                }
            }
            if ready.kernel != nil {
                try files.moveItem(at: home.kernel, to: home.previous.appendingPathComponent("vmlinux"))
                try files.moveItem(at: UpdateFiles.kernel(home), to: home.kernel)
            }
            try? files.removeItem(at: UpdateFiles.ready(home))
        } catch {
            rollback(home, reason: "the new version could not be put in place: \(error.localizedDescription)")
            return nil
        }
        return journal
    }

    /// The new release started: it is the installed one now.
    static func commit(_ home: Home, _ journal: Journal) {
        let files = FileManager.default
        var installed = Installed.read(home) ?? Installed(version: journal.to.version)
        installed.version = journal.to.version
        installed.build = journal.to.build
        installed.from = journal.to.from
        for (name, digest) in journal.to.images { installed.images[name] = digest }
        if let kernel = journal.to.kernel { installed.kernel = kernel }
        installed.updatedAt = UpdateFiles.stamp(Date())
        installed.write(home)

        if files.fileExists(atPath: UpdateFiles.list(home).path) {
            try? files.removeItem(at: home.installedList)
            try? files.moveItem(at: UpdateFiles.list(home), to: home.installedList)
        }
        try? files.removeItem(at: home.previous)
        try? files.removeItem(at: UpdateFiles.disks(home))
        write(Result(
            kind: "updated", version: journal.to.version, build: journal.to.build, from: journal.from,
            at: UpdateFiles.stamp(Date()), error: nil), home)
        dropUnusedFiles(home)
    }

    /// Put back what `begin` moved away: the old disks, the old kernel, and
    /// the data disks as they were. Safe to run at any point of a swap, and
    /// more than once.
    static func rollback(_ home: Home, reason: String) {
        let files = FileManager.default
        let journal = (try? Data(contentsOf: UpdateFiles.journal(home)))
            .flatMap { try? JSONDecoder().decode(Journal.self, from: $0) }
        let oldDisks = home.previous.appendingPathComponent("rootfs")
        let oldData = home.previous.appendingPathComponent("data")

        let kept = (try? files.contentsOfDirectory(atPath: oldDisks.path)) ?? []
        for file in kept {
            let inUse = home.rootfs.appendingPathComponent(file)
            try? files.removeItem(at: inUse)
            try? files.moveItem(at: oldDisks.appendingPathComponent(file), to: inUse)
        }
        // A new disk that took the place of nothing (the old release had no
        // disk for that image yet) goes too: the next start then gets that
        // image the way a first start does, from the release this Mac runs.
        for name in journal?.added ?? [] {
            for part in parts { try? files.removeItem(at: home.rootfs.appendingPathComponent("\(name).\(part)")) }
        }
        let oldKernel = home.previous.appendingPathComponent("vmlinux")
        if files.fileExists(atPath: oldKernel.path) {
            try? files.removeItem(at: home.kernel)
            try? files.moveItem(at: oldKernel, to: home.kernel)
        }
        for file in (try? files.contentsOfDirectory(atPath: oldData.path)) ?? [] {
            let inUse = home.data.appendingPathComponent(file)
            try? files.removeItem(at: inUse)
            try? files.moveItem(at: oldData.appendingPathComponent(file), to: inUse)
        }
        try? files.removeItem(at: home.previous)
        UpdateFiles.discardPrepared(home)

        if let journal {
            write(Result(
                kind: "rolledBack", version: journal.to.version, build: journal.to.build, from: journal.from,
                at: UpdateFiles.stamp(Date()), error: reason), home)
            // Not fetched again by itself: the same release would fail the same way.
            var settings = UpdateFiles.readSettings(home)
            settings.failedBuild = journal.to.build
            UpdateFiles.write(settings, home)
        }
        say("The update was undone: \(reason)")
    }

    private static func write(_ result: Result, _ home: Home) {
        try? FileManager.default.createDirectory(at: home.update, withIntermediateDirectories: true)
        try? JSONEncoder().encode(result).write(to: UpdateFiles.last(home), options: .atomic)
    }

    private static func dataDisks(_ home: Home) -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: home.data, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "ext4" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    /// `blobs/` keeps the files of the installed release and no others.
    static func dropUnusedFiles(_ home: Home) {
        guard let data = try? Data(contentsOf: home.installedList),
              let release = try? JSONDecoder().decode(Release.self, from: data)
        else { return }
        var keep = Set(release.images.flatMap { $0.blobs.map(\.sha256) })
        keep.insert(release.kernel.sha256)
        if let notices = release.notices { keep.insert(notices.sha256) }
        for file in (try? FileManager.default.contentsOfDirectory(atPath: home.blobs.path)) ?? [] where !keep.contains(file) {
            try? FileManager.default.removeItem(at: home.blobs.appendingPathComponent(file))
        }
    }
}
