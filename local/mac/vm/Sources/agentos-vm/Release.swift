import CryptoKit
import Foundation

/// A release: everything a Mac needs before its first start, as files anyone
/// can fetch. It is a folder that a web address or a path on this Mac names
/// (a path is how a release is packed inside the app, or tried before it is
/// published):
///
///   release.json            this list
///   blobs/sha256/<hash>     every file, named by the SHA-256 of its contents
///
/// The list names the Linux kernel and one image per container. An image is
/// its `index.json`, kept in the list itself, and the blobs that index leads
/// to. Because every file is named by its hash, a download is checked against
/// its own name, a file two images share is fetched once, and nothing but
/// `release.json` ever changes at an address. `local/mac/release.sh` makes one.
struct Release: Decodable, Sendable {
    /// Raised when the list changes in a way an older app cannot read.
    static let format = 1

    var format: Int
    /// The agent computer version these images are.
    var version: String
    /// Goes up with every release that is made (`local/mac/release.sh` writes
    /// the minute it was made, as a number). A Mac only ever moves to a higher
    /// one, so an old list cannot be handed to it as an update (Update.swift).
    /// A list without it is never offered as an update.
    var build: Int64?
    /// The commit the web app and the agent computer were built from.
    var commit: String?
    /// The oldest Mac app that can run these images. A Mac with an older app
    /// is told to get the new app first.
    var minApp: String?
    /// The newest release notes, newest first, for "What's new" on a Mac that
    /// does not have this release's code yet.
    var notes: [Note]?
    /// Whose software the release contains, and under which licences: a text
    /// file (`local/mac/notices.py`), fetched with the images and kept with them.
    var notices: Blob?
    var kernel: Blob
    var images: [Image]

    struct Blob: Decodable, Hashable, Sendable {
        var sha256: String
        var bytes: Int64
    }

    struct Note: Codable, Sendable {
        var id: String
        var date: String
        /// One title per language (`en`, `ja`, `zh-CN`).
        var title: [String: String]
    }

    struct Image: Decodable, Sendable {
        /// The container it is for (`db`, `web`, `computer`, …), or `vminit`
        /// for the VM's own start-up image.
        var name: String
        /// What the VM records once the image is unpacked (`rootfs/<name>.image`).
        var digest: String
        /// The image's `index.json`, as text.
        var index: String
        var blobs: [Blob]
        /// Size of the layers before compression, when the builder reports it.
        var unpackedBytes: Int64?
    }

    /// The VM's start-up image travels as one more image, under this name.
    static let startUpImage = "vminit"
}

/// Fills a folder with what its first start lacks, from a release.
///
/// Only what is missing is fetched: a Mac that has everything starts without
/// asking the release anything, so it starts with no network too. An image
/// that is already unpacked is left alone even when the release holds a newer
/// one: changing a version is the person's choice, not a side effect of
/// starting.
enum Setup {
    struct Missing {
        var kernel = false
        var startUpImage = false
        var images: [String] = []
        var isEmpty: Bool { !kernel && !startUpImage && images.isEmpty }
    }

    /// What a start would fail without.
    static func missing(home: Home, containers: [String]) -> Missing {
        let files = FileManager.default
        func there(_ url: URL) -> Bool { files.fileExists(atPath: url.path) }
        var missing = Missing()
        missing.kernel = !there(home.kernel)
        missing.startUpImage = !there(home.startUpDisk) && !exported(home, Release.startUpImage)
        for name in containers {
            let unpacked = ["ext4", "image", "config.json"].allSatisfy {
                there(home.rootfs.appendingPathComponent("\(name).\($0)"))
            }
            if !unpacked && !exported(home, name) { missing.images.append(name) }
        }
        return missing
    }

    private static func exported(_ home: Home, _ name: String) -> Bool {
        FileManager.default.fileExists(
            atPath: home.exports.appendingPathComponent(name).appendingPathComponent("index.json").path)
    }

    static func fill(home: Home, containers: [String], from location: String, key: Data? = nil) async throws {
        let missing = missing(home: home, containers: containers)
        if missing.isEmpty { return }

        let listAddress = try address(of: location)
        let base = listAddress.deletingLastPathComponent()
        let (release, listData) = try await list(at: listAddress, key: key)
        guard release.format == Release.format else {
            throw VMError("this release is in a newer format (\(release.format)) than this app reads (\(Release.format)). Update Agent OS.")
        }

        var wantedNames = missing.images
        if missing.startUpImage { wantedNames.append(Release.startUpImage) }
        var images: [Release.Image] = []
        for name in wantedNames {
            guard let image = release.images.first(where: { $0.name == name }) else {
                // The start-up image has another way in: its own registry.
                if name == Release.startUpImage { continue }
                throw VMError("the release at \(listAddress.absoluteString) has no \(name) image")
            }
            images.append(image)
        }
        var blobs = Set(images.flatMap(\.blobs))
        if missing.kernel { blobs.insert(release.kernel) }
        // Only the start-up image was missing, and this release leaves it to its registry.
        if blobs.isEmpty { return }
        // Whose software this is travels with it.
        if let notices = release.notices { blobs.insert(notices) }

        let kept = home.blobs
        try FileManager.default.createDirectory(at: kept, withIntermediateDirectories: true)
        let total = blobs.reduce(Int64(0)) { $0 + $1.bytes }
        try checkRoom(for: total, images: images, at: home.root)

        say("Downloading Agent OS \(release.version) (\(size(total)))")
        let tally = Tally(total: total)
        try await fetchAll(blobs, from: [base], into: kept, tally: tally)
        await tally.finish()

        try FileManager.default.createDirectory(at: home.exports, withIntermediateDirectories: true)
        for image in images { try assemble(image, from: kept, into: home.exports) }
        if missing.kernel {
            let beside = home.root.appendingPathComponent(".vmlinux.tmp")
            try? FileManager.default.removeItem(at: beside)
            try FileManager.default.copyItem(at: kept.appendingPathComponent(release.kernel.sha256), to: beside)
            try FileManager.default.moveItem(at: beside, to: home.kernel)
        }
        // The files stay in `blobs/`: the next release shares most of them, so
        // an update fetches only the ones that changed (Update.swift).
        // Which release this folder was filled from, for the day it is asked
        // whether a newer one exists.
        var installed = Installed.read(home) ?? Installed(version: release.version)
        installed.version = release.version
        installed.build = release.build
        installed.from = listAddress.absoluteString
        for image in images { installed.images[image.name] = image.digest }
        if missing.kernel { installed.kernel = release.kernel.sha256 }
        installed.write(home)
        try? listData.write(to: home.installedList, options: .atomic)
        say("Downloaded Agent OS \(release.version)")
    }

    /// Several files at once. A few at a time: enough to fill a fast line, few
    /// enough to resume cleanly. Each is looked for in `sources` in order: a
    /// folder on this Mac first (a release packed in the app), then the web.
    static func fetchAll(_ blobs: Set<Release.Blob>, from sources: [URL], into folder: URL, tally: Tally) async throws {
        let ordered = blobs.sorted { $0.bytes > $1.bytes }
        try await withThrowingTaskGroup(of: Void.self) { group in
            var next = ordered.makeIterator()
            var running = 0
            while true {
                while running < 4, let blob = next.next() {
                    running += 1
                    group.addTask { try await fetch(blob, from: sources, into: folder, tally: tally) }
                }
                guard running > 0 else { break }
                try await group.next()
                running -= 1
            }
        }
    }

    /// One image as the folder the VM loads: its list and links to its files.
    /// Put together beside its place and moved in whole, so nothing ever finds
    /// half of one.
    static func assemble(_ image: Release.Image, from blobs: URL, into exports: URL) throws {
        let place = exports.appendingPathComponent(image.name)
        let beside = exports.appendingPathComponent(".\(image.name).tmp")
        try? FileManager.default.removeItem(at: beside)
        let blobFolder = beside.appendingPathComponent("blobs/sha256")
        try FileManager.default.createDirectory(at: blobFolder, withIntermediateDirectories: true)
        try Data(#"{"imageLayoutVersion":"1.0.0"}"#.utf8).write(to: beside.appendingPathComponent("oci-layout"))
        try Data(image.index.utf8).write(to: beside.appendingPathComponent("index.json"))
        for blob in image.blobs {
            // A link, not a copy: a file two images share is on the disk once.
            try FileManager.default.linkItem(
                at: blobs.appendingPathComponent(blob.sha256),
                to: blobFolder.appendingPathComponent(blob.sha256))
        }
        try? FileManager.default.removeItem(at: place)
        try FileManager.default.moveItem(at: beside, to: place)
    }

    // MARK: The list

    /// A web address, a `file:` address, or a path: to `release.json`, or to the folder that holds it.
    static func address(of location: String) throws -> URL {
        var url: URL
        if location.hasPrefix("http://") || location.hasPrefix("https://") || location.hasPrefix("file://") {
            guard let parsed = URL(string: location) else { throw VMError("not an address: \(location)") }
            url = parsed
        } else {
            url = URL(fileURLWithPath: location)
        }
        if url.pathExtension != "json" { url = url.appendingPathComponent("release.json") }
        return url
    }

    /// The list, and the bytes it came as.
    ///
    /// A list from the web is only used when it is signed with the key this
    /// app was built with (`key`, see ReleaseKey.swift): the list names every
    /// file by its hash, so a list that is ours makes every file ours, and
    /// nobody who gets into the file store can hand a Mac other images. A list
    /// in a folder on this Mac needs no signature: it is packed in the app,
    /// which macOS checks, or a developer chose it. An app built with no key
    /// (a development build) takes a list as it comes.
    static func list(at address: URL, key: Data?) async throws -> (Release, Data) {
        let data: Data
        if address.isFileURL {
            guard let found = try? Data(contentsOf: address) else {
                throw VMError("no release at \(address.path)")
            }
            data = found
        } else {
            do {
                var read = try await get(address, what: "the release list")
                if let key {
                    // The list and its signature are two files, replaced one
                    // after the other when a release is published. A Mac that
                    // reads between the two gets a pair that does not match:
                    // read both once more before deciding the list is not ours.
                    var ours = false
                    for attempt in 0..<2 {
                        if attempt > 0 {
                            try await Task.sleep(for: .seconds(3))
                            read = try await get(address, what: "the release list")
                        }
                        let signature = try await get(address.appendingPathExtension("sig"), what: "the release list's signature")
                        if ReleaseKey.verify(read, signature: signature, key: key) {
                            ours = true
                            break
                        }
                    }
                    guard ours else {
                        throw VMError("the release list at \(address.absoluteString) is not signed by Agent OS, so it was not used")
                    }
                }
                data = read
            } catch let error as VMError {
                throw error
            } catch {
                throw VMError("Agent OS could not reach its download (\(address.host ?? address.absoluteString)): \(error.localizedDescription). Check this Mac's internet connection, then start again.")
            }
        }
        do {
            return (try JSONDecoder().decode(Release.self, from: data), data)
        } catch {
            throw VMError("the release list at \(address.absoluteString) could not be read: \(error)")
        }
    }

    private static func get(_ address: URL, what: String) async throws -> Data {
        // Never an answer some cache kept: the list is the one file that changes.
        var request = URLRequest(url: address)
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        let (body, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw VMError("\(what) answered \((response as? HTTPURLResponse)?.statusCode ?? 0)")
        }
        return body
    }

    // MARK: One file

    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        // How long a download may say nothing before it is tried again.
        configuration.timeoutIntervalForRequest = 60
        configuration.httpMaximumConnectionsPerHost = 4
        return URLSession(configuration: configuration)
    }()

    /// One file into `folder`, under its hash, checked. A download that was
    /// cut off goes on from where it stopped.
    private static func fetch(_ blob: Release.Blob, from sources: [URL], into folder: URL, tally: Tally) async throws {
        let place = folder.appendingPathComponent(blob.sha256)
        if fileSize(place) == blob.bytes {
            // Checked when it was moved here by an earlier run.
            await tally.add(blob.bytes)
            return
        }
        // A folder on this Mac that has the file wins over the web.
        let candidates = sources.map { $0.appendingPathComponent("blobs/sha256/\(blob.sha256)") }
        guard let source = candidates.first(where: { $0.isFileURL && FileManager.default.fileExists(atPath: $0.path) })
            ?? candidates.first(where: { !$0.isFileURL }) ?? candidates.first
        else { throw VMError("nowhere to get \(blob.sha256.prefix(12))… from") }
        let part = folder.appendingPathComponent("\(blob.sha256).part")

        var counted: Int64 = 0
        var lastError: Error?
        for attempt in 0..<5 {
            if attempt > 0 { try await Task.sleep(for: .seconds(Double(attempt) * 2)) }
            do {
                let digest = source.isFileURL
                    ? try copy(source, to: part)
                    : try await download(source, to: part, expecting: blob.bytes) { more in
                        counted += more
                        await tally.add(more)
                    }
                guard digest == blob.sha256, fileSize(part) == blob.bytes else {
                    // Not the file the list names. Start it over; never use it.
                    try? FileManager.default.removeItem(at: part)
                    await tally.add(-counted)
                    counted = 0
                    throw VMError("a downloaded file was not the one the release names (\(blob.sha256.prefix(12))…)")
                }
                if source.isFileURL { await tally.add(blob.bytes) }
                try? FileManager.default.removeItem(at: place)
                try FileManager.default.moveItem(at: part, to: place)
                return
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                lastError = error
            }
        }
        throw VMError("the download did not finish: \(lastError.map { "\($0)" } ?? "unknown error"). Check this Mac's internet connection, then start again: it goes on from where it stopped.")
    }

    /// From a folder on this Mac: a copy (no extra space on this disk), then its hash.
    private static func copy(_ source: URL, to part: URL) throws -> String {
        try? FileManager.default.removeItem(at: part)
        guard FileManager.default.fileExists(atPath: source.path) else {
            throw VMError("the release has no file \(source.lastPathComponent.prefix(12))…")
        }
        try FileManager.default.copyItem(at: source, to: part)
        var hasher = SHA256()
        try read(part) { hasher.update(data: $0) }
        return hex(hasher.finalize())
    }

    /// From a web address, appended to what an earlier try left. Returns the
    /// hash of the whole file.
    private static func download(
        _ source: URL, to part: URL, expecting bytes: Int64, counted: (Int64) async -> Void
    ) async throws -> String {
        var hasher = SHA256()
        var have = fileSize(part) ?? 0
        if have > bytes {
            try? FileManager.default.removeItem(at: part)
            have = 0
        }
        if have > 0 {
            try read(part) { hasher.update(data: $0) }
            await counted(have)
        }
        if have == bytes { return hex(hasher.finalize()) }

        var request = URLRequest(url: source)
        if have > 0 { request.setValue("bytes=\(have)-", forHTTPHeaderField: "Range") }
        let (stream, response) = try await session.bytes(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 200, have > 0 {
            // The whole file came back, not the rest of it: begin again.
            await counted(-have)
            have = 0
            hasher = SHA256()
            try? FileManager.default.removeItem(at: part)
        } else if status != 200, status != 206 {
            throw VMError("the download answered \(status) for \(source.lastPathComponent.prefix(12))…")
        }
        if !FileManager.default.fileExists(atPath: part.path) {
            FileManager.default.createFile(atPath: part.path, contents: nil)
        }
        let handle = try FileHandle(forWritingTo: part)
        defer { try? handle.close() }
        try handle.seekToEnd()

        var buffer: [UInt8] = []
        buffer.reserveCapacity(chunk)
        func flush() async throws {
            guard !buffer.isEmpty else { return }
            let data = Data(buffer)
            try handle.write(contentsOf: data)
            hasher.update(data: data)
            await counted(Int64(buffer.count))
            buffer.removeAll(keepingCapacity: true)
        }
        for try await byte in stream {
            buffer.append(byte)
            if buffer.count >= chunk { try await flush() }
        }
        try await flush()
        return hex(hasher.finalize())
    }

    private static let chunk = 1 << 20

    private static func read(_ url: URL, _ each: (Data) -> Void) throws {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        while let data = try handle.read(upToCount: chunk), !data.isEmpty { each(data) }
    }

    static func fileSize(_ url: URL) -> Int64? {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value
    }

    private static func hex(_ digest: SHA256.Digest) -> String {
        digest.map { String(format: "%02x", $0) }.joined()
    }

    /// The SHA-256 of a file on this Mac, or nil when it cannot be read.
    static func hash(of url: URL) -> String? {
        var hasher = SHA256()
        guard (try? read(url) { hasher.update(data: $0) }) != nil else { return nil }
        return hex(hasher.finalize())
    }

    // MARK: Room

    /// The download and the unpacked disks coexist during setup. Use the
    /// builder's layer sizes when denser compression exceeds the old estimate.
    private static func checkRoom(for download: Int64, images: [Release.Image], at folder: URL) throws {
        let values = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        guard let free = values?.volumeAvailableCapacityForImportantUsage else { return }
        let unpacked = images.reduce(0.0) { $0 + Double(max(0, $1.unpackedBytes ?? 0)) }
        let downloaded = Double(download)
        let gib = Double(1 << 30)
        let needed = downloaded + max(downloaded * 3, unpacked) + 2 * gib
        if Double(free) < needed {
            let required = String(format: "%.1f GB", needed / gib)
            throw VMError("this Mac's disk has \(size(free)) free and Agent OS needs about \(required) to set itself up. Free some space, then start again.")
        }
    }

    static func size(_ bytes: Int64) -> String {
        let gb = Double(bytes) / 1_073_741_824
        return gb >= 1 ? String(format: "%.1f GB", gb) : "\(max(1, bytes / 1_048_576)) MB"
    }
}

/// How far the download is. Says so twice: in a line a program reads
/// (`SETUP {"done":…,"total":…}`, at most twice a second, for the app's
/// progress bar) and, every tenth of the way, in a line a person reads.
///
/// An update downloads behind the running app, where there is no bar to
/// fill: it passes `report` and gets the numbers itself, and no lines are said.
actor Tally {
    private let total: Int64
    private var done: Int64 = 0
    private var lastLine = Date.distantPast
    private var lastTenth = 0
    private let report: (@Sendable (_ done: Int64, _ total: Int64) async -> Void)?

    init(total: Int64, report: (@Sendable (_ done: Int64, _ total: Int64) async -> Void)? = nil) {
        self.total = total
        self.report = report
    }

    func add(_ bytes: Int64) async {
        done = max(0, done + bytes)
        let now = Date()
        if now.timeIntervalSince(lastLine) >= 0.5 {
            lastLine = now
            await line()
        }
        guard report == nil else { return }
        let tenth = total > 0 ? Int(done * 10 / total) : 10
        if tenth > lastTenth, tenth < 10 {
            lastTenth = tenth
            say("Downloaded \(Int(done * 100 / total))% (\(Setup.size(done)) of \(Setup.size(total)))")
        }
    }

    func finish() async {
        done = total
        await line()
    }

    private func line() async {
        if let report {
            await report(done, total)
        } else {
            say(#"SETUP {"done":\#(done),"total":\#(total)}"#)
        }
    }
}
