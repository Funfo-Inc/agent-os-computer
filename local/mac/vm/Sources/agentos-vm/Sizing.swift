import Foundation

/// How big the VM is: how many of this Mac's processors it may use and how
/// much of its memory. The person picks one of a few sizes in Settings →
/// Overview; the choice is saved in `size.json` in the folder and read at
/// every start. The VM cannot change size while it runs (the Virtualization
/// framework fixes both when it boots), so a new size takes a restart.
///
/// Three rules decide what is offered:
///
///   1. **At most half of this Mac's memory.** The VM gives back none of the
///      memory it has touched until it stops (there is no balloon device in
///      Apple's Containerization package), and Linux fills free memory with
///      its cache. So a VM sized near the Mac's own memory slowly squeezes
///      macOS and every other app. Half leaves the Mac its own share.
///   2. **No more processors than this Mac has.** A size names a number of
///      processors; on a Mac with fewer, it gets all of the Mac's.
///   3. **The standard size is always offered**, even where it breaks rule 1
///      (an 8 GB Mac): it is what every Mac ran before the size could be
///      chosen, and what a Mac runs until its person picks another.
///
/// The extra memory goes to the agent computer, the part that grows with
/// use (a browser, a coding run, a build). The rest of the stack keeps the
/// same share at every size (`keptForTheRestGb`).
struct VMSize: Codable, Equatable, Sendable {
    var cpus: Int
    var memoryGb: Int
}

/// This Mac, as the sizes see it.
struct MacSize: Codable, Equatable, Sendable {
    var cpus: Int
    var memoryGb: Int

    static func here() -> MacSize {
        let info = ProcessInfo.processInfo
        return MacSize(cpus: info.activeProcessorCount, memoryGb: Int(info.physicalMemory >> 30))
    }
}

enum Sizing {
    /// What every Mac ran before the size could be chosen.
    static let standard = VMSize(cpus: 4, memoryGb: 6)

    /// The sizes, smallest first. A step for each common amount of memory a
    /// Mac comes with: 16 GB gets 8, 24 GB gets 12, 32 GB gets 16, and so on.
    static let ladder: [VMSize] = [
        standard,
        VMSize(cpus: 6, memoryGb: 8),
        VMSize(cpus: 6, memoryGb: 12),
        VMSize(cpus: 8, memoryGb: 16),
        VMSize(cpus: 8, memoryGb: 24),
        VMSize(cpus: 10, memoryGb: 32),
    ]

    /// What the database, the web app, the sign-in, data and file services and
    /// the gateway are left at every size. The agent computer gets the rest,
    /// as its own memory limit, which is what it sizes how many runs it takes
    /// at once from (apps/mastra-runtime/src/runtime-limits.ts). At the
    /// standard size this is the 4 GB it always had.
    static let keptForTheRestGb = 2

    /// The agent computer's memory limit in a VM of this size.
    static func computerMemoryMb(_ size: VMSize) -> Int {
        max(size.memoryGb - keptForTheRestGb, 2) * 1024
    }

    /// The sizes this Mac may pick, smallest first.
    static func options(on mac: MacSize) -> [VMSize] {
        ladder.compactMap { step in
            guard step == standard || step.memoryGb * 2 <= mac.memoryGb else { return nil }
            return VMSize(cpus: max(1, min(step.cpus, mac.cpus)), memoryGb: step.memoryGb)
        }
    }

    /// The offered size with this much memory, or nil.
    static func option(memoryGb: Int, on mac: MacSize) -> VMSize? {
        options(on: mac).first { $0.memoryGb == memoryGb }
    }

    enum Source: String, Codable, Sendable {
        /// `--cpus` / `--memory-gb` were given: the size cannot be changed from the app.
        case flags
        /// The person's choice, in `size.json`.
        case chosen
        /// Nothing chosen yet.
        case standard
    }

    /// The size a start uses: the flags when given, else the saved choice,
    /// else the standard size. A saved choice this Mac does not offer (the
    /// folder was moved to a Mac with less memory, or a later version changed
    /// the steps) becomes the biggest offered size that is not bigger.
    static func atStart(flags: VMSize?, saved: VMSize?, on mac: MacSize) -> (size: VMSize, source: Source) {
        if let flags { return (flags, .flags) }
        guard let saved else { return (option(memoryGb: standard.memoryGb, on: mac) ?? standard, .standard) }
        let fitting = options(on: mac).last { $0.memoryGb <= saved.memoryGb } ?? standard
        return (fitting, .chosen)
    }

    // MARK: size.json

    static func saved(at file: URL) -> VMSize? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(VMSize.self, from: data)
    }

    static func save(_ size: VMSize, at file: URL) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        try encoder.encode(size).write(to: file, options: .atomic)
    }

    /// Picking the standard size again removes the choice, so the Mac follows
    /// whatever a later version makes standard.
    static func clear(at file: URL) {
        try? FileManager.default.removeItem(at: file)
    }
}

/// What the web app is told about the size (GET /size on the bridge).
struct SizeStatus: Codable, Sendable {
    /// The size this start runs at.
    var running: VMSize
    /// The size the next start will use. Differs from `running` after a
    /// new size is picked and before the restart.
    var next: VMSize
    var source: Sizing.Source
    var standard: VMSize
    var options: [VMSize]
    var mac: MacSize
    /// The agent computer's share of `running`, and of `next`.
    var computerMemoryGb: Int
    var nextComputerMemoryGb: Int
    /// What the rest of the stack keeps at any size: an option's share for
    /// the agent computer is its memory less this.
    var keptForTheRestGb: Int
}

/// The size this process started at, and what a new choice would change.
struct SizeSetting: Sendable {
    let running: VMSize
    let source: Sizing.Source
    let mac: MacSize
    let file: URL

    func status() -> SizeStatus {
        let next = source == .flags
            ? running
            : Sizing.atStart(flags: nil, saved: Sizing.saved(at: file), on: mac).size
        return SizeStatus(
            running: running, next: next, source: source, standard: Sizing.standard,
            options: Sizing.options(on: mac), mac: mac,
            computerMemoryGb: Sizing.computerMemoryMb(running) / 1024,
            nextComputerMemoryGb: Sizing.computerMemoryMb(next) / 1024,
            keptForTheRestGb: Sizing.keptForTheRestGb)
    }

    /// Save the size the next start uses. Refused for a size this Mac is not
    /// offered, and when the flags fix the size.
    func choose(memoryGb: Int) throws -> SizeStatus {
        guard source != .flags else {
            throw SizeRefused("This copy was started with a fixed size (--cpus / --memory-gb).")
        }
        guard let size = Sizing.option(memoryGb: memoryGb, on: mac) else {
            throw SizeRefused("This Mac does not offer \(memoryGb) GB.")
        }
        if size.memoryGb == Sizing.standard.memoryGb {
            Sizing.clear(at: file)
        } else {
            try Sizing.save(size, at: file)
        }
        return status()
    }
}

struct SizeRefused: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}
