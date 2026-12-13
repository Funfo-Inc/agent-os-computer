import Foundation

/// Run with the sizes' source:
/// swiftc local/mac/vm/Sources/agentos-vm/Sizing.swift \
///   local/mac/tests/SizingTests.swift -o /tmp/check-sizing && /tmp/check-sizing
@main
enum SizingTests {
    static func memory(_ sizes: [VMSize]) -> [Int] { sizes.map(\.memoryGb) }

    static func same<T: Equatable>(_ got: T, _ want: T, line: UInt = #line) {
        precondition(got == want, "line \(line): got \(got), want \(want)")
    }

    static func main() throws {
        // What each common Mac is offered: at most half its memory, and the
        // standard size always, even on an 8 GB Mac.
        same(memory(Sizing.options(on: MacSize(cpus: 8, memoryGb: 8))), [6])
        same(memory(Sizing.options(on: MacSize(cpus: 8, memoryGb: 16))), [6, 8])
        same(memory(Sizing.options(on: MacSize(cpus: 11, memoryGb: 18))), [6, 8])
        same(memory(Sizing.options(on: MacSize(cpus: 14, memoryGb: 24))), [6, 8, 12])
        same(memory(Sizing.options(on: MacSize(cpus: 10, memoryGb: 32))), [6, 8, 12, 16])
        same(memory(Sizing.options(on: MacSize(cpus: 14, memoryGb: 48))), [6, 8, 12, 16, 24])
        same(memory(Sizing.options(on: MacSize(cpus: 16, memoryGb: 128))), [6, 8, 12, 16, 24, 32])

        // Never more processors than the Mac has.
        same(Sizing.options(on: MacSize(cpus: 8, memoryGb: 64)).map(\.cpus), [4, 6, 6, 8, 8, 8])

        // The agent computer gets the extra memory; at the standard size the 4 GB it always had.
        same(Sizing.computerMemoryMb(Sizing.standard), 4096)
        same(Sizing.computerMemoryMb(VMSize(cpus: 6, memoryGb: 12)), 10 * 1024)

        let mac = MacSize(cpus: 14, memoryGb: 24)
        // Nothing chosen: the standard size.
        same(Sizing.atStart(flags: nil, saved: nil, on: mac).size, Sizing.standard)
        same(Sizing.atStart(flags: nil, saved: nil, on: mac).source, .standard)
        // The flags win over a choice.
        let flags = VMSize(cpus: 2, memoryGb: 4)
        same(Sizing.atStart(flags: flags, saved: VMSize(cpus: 6, memoryGb: 12), on: mac).size, flags)
        same(Sizing.atStart(flags: flags, saved: nil, on: mac).source, .flags)
        // A choice this Mac offers.
        same(Sizing.atStart(flags: nil, saved: VMSize(cpus: 6, memoryGb: 12), on: mac).size, VMSize(cpus: 6, memoryGb: 12))
        // A choice it does not (the folder came from a bigger Mac): the biggest offered that is not bigger.
        same(Sizing.atStart(flags: nil, saved: VMSize(cpus: 8, memoryGb: 24), on: mac).size, VMSize(cpus: 6, memoryGb: 12))
        // A step a later version removed: the next one down.
        same(Sizing.atStart(flags: nil, saved: VMSize(cpus: 6, memoryGb: 10), on: mac).size, VMSize(cpus: 6, memoryGb: 8))

        // Saving: a size picked is read back at the next start; the standard
        // size removes the file; a size this Mac is not offered is refused.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("sizing-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("size.json")
        let setting = SizeSetting(running: Sizing.standard, source: .standard, mac: mac, file: file)
        same(setting.status().next, Sizing.standard)
        same(try setting.choose(memoryGb: 12).next, VMSize(cpus: 6, memoryGb: 12))
        same(Sizing.saved(at: file), VMSize(cpus: 6, memoryGb: 12))
        same(setting.status().running, Sizing.standard)
        same(setting.status().nextComputerMemoryGb, 10)
        same(try setting.choose(memoryGb: 6).next, Sizing.standard)
        same(FileManager.default.fileExists(atPath: file.path), false)
        var refused = false
        do { _ = try setting.choose(memoryGb: 16) } catch is SizeRefused { refused = true }
        same(refused, true)
        // A size fixed by the flags cannot be changed.
        let fixed = SizeSetting(running: flags, source: .flags, mac: mac, file: file)
        refused = false
        do { _ = try fixed.choose(memoryGb: 8) } catch is SizeRefused { refused = true }
        same(refused, true)
        same(fixed.status().next, flags)

        print("sizing: all checks passed")
    }
}
