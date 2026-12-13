import Containerization
import ContainerizationEXT4
import ContainerizationExtras
import Darwin
import Foundation
import SystemPackage

/// Keeping the disks whole when the VM is cut off: this tool killed, the Mac
/// losing power, a forced shutdown. A stop that is asked for closes everything
/// in order (`Machine.stop`); this is for the stops nobody asked for.
///
/// Three things, and each covers what the others cannot:
///
///   1. **Every disk has a journal.** A file system without one can be left
///      half-written: a folder that names a file whose record was never
///      written, a free-space count that is off. Seen on 2026-11-29 with no
///      journal: an empty copy cut off two seconds after its first start had
///      704 database files unreadable, and the database never started again.
///      With a journal, Linux finishes or drops the half-written change at
///      the next mount. Apple's formatter writes the journal when asked to;
///      it was not being asked.
///
///   2. **The data disks are checked before anything mounts them**
///      (`e2fsck -p`), at every start. On a disk that was closed properly
///      this takes a few thousandths of a second. It replays a journal left
///      by a hard stop, puts right what a journal does not cover, and is how
///      a disk made before 2026-11-29 gets its journal (`tune2fs`).
///
///   3. **What is written goes through the journal too** (`data=journal`).
///      Linux normally journals only a file's record: its name, its length.
///      The contents follow up to half a minute later, so a VM cut off in
///      between comes back with records that are ahead of their files. Seen
///      three times on 2026-11-29, with journals already in place: the agent
///      computer could not start on a Keychain file of 0 bytes, saved four
///      seconds before the cut; the web app could not start on an empty
///      `.next/.key`; and the database refused a settings file whose newest
///      lines were zero bytes (its length had been saved, the lines had
///      not). With the contents in the journal, a record and its contents
///      are saved in one step: after a hard stop the disk is as it was at one
///      moment, at most five seconds before. The cost was measured the same
///      day: nothing for many small files or for writes that are synced, and
///      a single 1 GB file is written at 0.9 GB a second, down from 1.5.
///      Each journal entry also carries a checksum (`journal_checksum`), so
///      one that reached the Mac's drive only in part is left out, not
///      replayed.
///
/// The check needs a program inside the VM and a moment when the disks are
/// attached and not yet mounted. A container's disks are mounted when the
/// container starts, so the moment is between the VM coming up and the first
/// container starting. The program is `e2fsprogs`, which the agent computer's
/// image has (Debian's base image brings it). So one more container, `disks`,
/// starts first. Its own disk is a few empty folders made here; `/usr` in it
/// is the agent computer's `/usr`, read-only. Every disk of the VM appears in
/// a container's `/dev`, which is how it reaches disks that are not its own.
///
/// Not covered in full: a Mac that loses power in the middle of a write. The
/// disks are files on the Mac, and macOS is asked to save them (`fsync`), not
/// to wait until the drive itself confirms it has them (`F_FULLFSYNC`).
/// Measured on 2026-11-29: with the drive confirming, a write that is synced
/// takes 15 ms where it takes 0.3 ms, and a first start 51 s where it takes
/// 30. That is every save the database makes, so it is left off. The journal
/// and its checksums make a power cut much less likely to do harm; they do
/// not make it impossible.
enum Disks {
    /// The container that does the check. It says what it found in `logs/disks.log`.
    static let checker = "disks"

    /// The journal of a data disk: the formatter's own size (a 64th of the
    /// disk, 128 MB at most). The mode is written into the disk as well as
    /// asked for at every mount (`mountOptions`).
    static let dataJournal = EXT4.JournalConfig(defaultMode: .journal)
    /// The same size in megabytes, for a journal added to a disk that has none.
    static let dataJournalMb = 128

    /// How a disk with a journal is mounted (3 above): the data disks, and
    /// the disks the images are unpacked onto, where containers also write
    /// as they start.
    static let journalOptions = ["data=journal", "journal_checksum"]

    /// How this disk is mounted. Linux refuses the journal's options on a
    /// disk that has none, so one made before 2026-11-29 is mounted as it
    /// always was, until it gets its journal (a data disk: at its next
    /// check) or is made again (an image's disk: when the image is handed
    /// over again, which `local/mac/dev.sh` does for these).
    static func mountOptions(for disk: URL) -> [String] {
        hasJournal(disk) == true ? journalOptions : []
    }

    /// The journal of a disk an image is unpacked onto. Smaller: little is
    /// written there after the unpacking, and there are seven of them.
    static let imageJournal = EXT4.JournalConfig(size: UInt64(32).mib(), defaultMode: .journal)

    /// Whether the file system in a disk file has a journal. Nil when the
    /// file does not hold an ext4 file system that can be read.
    static func hasJournal(_ disk: URL) -> Bool? {
        guard let handle = try? FileHandle(forReadingFrom: disk) else { return nil }
        defer { try? handle.close() }
        // The superblock starts at byte 1024. In it: the magic number 0xEF53
        // at 0x38, and the "compatible features" at 0x5C, where bit 2 is
        // "has a journal".
        guard (try? handle.seek(toOffset: 1024)) != nil,
              let block = try? handle.read(upToCount: 0x60), block.count == 0x60
        else { return nil }
        let bytes = [UInt8](block)
        guard bytes[0x38] == 0x53, bytes[0x39] == 0xEF else { return nil }
        return bytes[0x5C] & 0x04 != 0
    }

    /// The checker's own disk: the folders its mounts go on, and the three
    /// links Debian has at its root, so `/bin/sh` and the loader in `/lib`
    /// are found in the `/usr` it borrows. Made again at every start, so it
    /// needs no care of its own.
    static func makeRoot(at disk: URL) throws {
        try? FileManager.default.removeItem(at: disk)
        let filesystem = try EXT4.Formatter(FilePath(disk.path), minDiskSize: UInt64(4).mib())
        let folder = EXT4.Inode.Mode(.S_IFDIR, 0o755)
        for name in ["usr", "proc", "sys", "dev", "tmp", "run"] {
            try filesystem.create(path: FilePath("/\(name)"), mode: folder)
        }
        let link = EXT4.Inode.Mode(.S_IFLNK, 0o777)
        for name in ["bin", "sbin", "lib"] {
            try filesystem.create(path: FilePath("/\(name)"), link: FilePath("usr/\(name)"), mode: link)
        }
        try filesystem.close()
    }

    /// A copy of a data disk as it is now, beside it, taking no room until
    /// the two differ (the Mac's file system shares what is the same). Kept
    /// while a disk made before 2026-11-29 gets its journal, and removed by
    /// the first start that works after that.
    static func keptCopy(of disk: URL) -> URL { disk.appendingPathExtension("before-journal") }

    static func keepCopy(of disk: URL) -> Bool {
        let copy = keptCopy(of: disk)
        if FileManager.default.fileExists(atPath: copy.path) { return true }
        return clonefile(disk.path, copy.path, 0) == 0
    }
}

/// One data disk and the container it belongs to.
struct DataDisk: Sendable {
    let name: String
    let container: String
    /// Where the container sees it.
    let path: String
    /// Made before disks had journals: it gets one after its check.
    let needsJournal: Bool
}

extension Machine {
    /// Adds the container that checks the data disks. It borrows the agent
    /// computer's programs, so without that container there is no check.
    func addDiskChecker(cpus: Int) async throws {
        try Disks.makeRoot(at: home.diskCheckRoot)
        let out = try LogWriter(home.logs.appendingPathComponent("\(Disks.checker).log"))
        // Where the VM mounts the agent computer's disk before any container starts.
        let programs = "/run/container/\(Stack.computer)/rootfs/usr"
        try await pod.addContainer(
            Disks.checker,
            rootfs: .block(format: "ext4", source: home.diskCheckRoot.path, destination: "/", options: [])
        ) { config in
            // It only has to be there: the check is run in it, one command at a time.
            config.process.arguments = ["/usr/bin/sleep", "infinity"]
            config.process.stdout = out
            config.process.stderr = out
            config.cpus = cpus
            config.memoryInBytes = UInt64(1024).mib()
            config.mounts.append(.any(type: "none", source: programs, destination: "/usr", options: ["bind", "ro"]))
        }
    }

    /// Check every data disk, before the containers that use them start.
    /// Nothing here stops a start: a check that cannot run says so and the
    /// start goes on, as it did before there was a check.
    func checkDisks() async {
        guard !dataDisks.isEmpty, hasDiskChecker else { return }
        let log = try? LogWriter(home.logs.appendingPathComponent("\(Disks.checker).log"))
        func note(_ text: String) {
            try? log?.write(Data("\(ISO8601DateFormatter().string(from: Date())) \(text)\n".utf8))
        }
        defer { try? log?.close() }
        do {
            // Which device each disk is in this VM: the letters are given out
            // in no fixed order, so they are read, never assumed.
            let attached = try await pod.withVirtualMachineInstance { $0.mounts }
            var devices: [(disk: DataDisk, device: String)] = []
            for disk in dataDisks {
                let found = attached[disk.container]?.first { $0.destination == disk.path && $0.source.hasPrefix("/dev/") }
                guard let device = found?.source else { throw VMError("the VM has no device for the \(disk.name) disk") }
                devices.append((disk, device))
            }
            try await pod.startContainer(Disks.checker)
            // The programs come with the agent computer's image. Say so
            // plainly if one day they do not.
            let tools = try await run(Disks.checker, ["sh", "-c", "command -v e2fsck && command -v tune2fs"])
            guard tools.code == 0 else { throw VMError("the agent computer's image has no e2fsck or no tune2fs") }
            for (disk, device) in devices {
                do {
                    try await check(disk, device: device, note: note)
                } catch {
                    note("\(disk.name): not checked: \(error)")
                    say("The \(disk.name) disk was not checked: \(error)")
                }
            }
        } catch {
            note("not checked: \(error)")
            say("The disks were not checked: \(error)")
        }
        try? await pod.stopContainer(Disks.checker)
    }

    /// `e2fsck` answers with a sum: 1 = it put something right, 2 = the same
    /// and the system should restart, 4 = something is still wrong, 8 and up
    /// = it could not run.
    private func check(_ disk: DataDisk, device: String, note: (String) -> Void) async throws {
        note("\(disk.name) (\(device)): e2fsck -p")
        // -p: put right, without asking, everything that can be put right safely.
        var result = try await run(Disks.checker, ["e2fsck", "-p", device], timeout: 1800)
        note("\(disk.name): exit \(result.code)\n\(result.output)")
        let replayed = result.output.contains("recovering journal")
        if result.code >= 4 && result.code < 8 {
            // What -p leaves for a person to decide. Nobody is there to ask,
            // and a disk left as it is does not start at all: take every repair.
            say("The \(disk.name) disk has faults a quick check does not put right. Repairing it")
            note("\(disk.name): e2fsck -fy")
            result = try await run(Disks.checker, ["e2fsck", "-fy", device], timeout: 3600)
            note("\(disk.name): exit \(result.code)\n\(result.output)")
        }
        if result.code >= 4 {
            let what = result.code >= 8 ? "could not be checked" : "could not be put right"
            say("The \(disk.name) disk \(what). What the check said is in logs/\(Disks.checker).log")
            return
        }
        if result.code != 0 || replayed {
            say("The \(disk.name) disk was not closed properly last time. It has been put right")
        }
        guard disk.needsJournal else { return }
        say("Giving the \(disk.name) disk a journal")
        let added = try await run(
            Disks.checker,
            // -o journal_data: what is written goes through the journal from
            // the mount that follows, with nothing asked for at that mount.
            ["tune2fs", "-O", "has_journal", "-J", "size=\(Disks.dataJournalMb)", "-o", "journal_data", device],
            timeout: 900)
        note("\(disk.name): tune2fs -O has_journal -o journal_data: exit \(added.code)\n\(added.output)")
        if added.code != 0 { say("The \(disk.name) disk did not get its journal. It is used as it is") }
    }

    /// The start worked with the disks as they are now, so the copies kept
    /// from before their journals are not needed.
    func dropKeptCopies() {
        for disk in dataDisks {
            try? FileManager.default.removeItem(at: Disks.keptCopy(of: home.data.appendingPathComponent("\(disk.name).ext4")))
        }
    }
}
