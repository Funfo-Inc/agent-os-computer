// What this Mac plays, for a meeting recording.
//
// The web app records a meeting as two tracks: the person's microphone, and
// the meeting's own sound (the other side). In a browser the second comes from
// Chrome's share picker. The app's window is WebKit, which has no such picker,
// so the app listens itself: a Core Audio tap on everything this Mac plays
// (macOS 14.2 and later), which needs no screen recording and shows no picker.
// macOS asks the person once ("System Audio Recording Only", for which the app
// says why in NSAudioCaptureUsageDescription).
//
// The tap hands over the mixed sound of every program. This file turns it into
// one channel of 16-bit samples and keeps them until the window takes them
// (`drain`), a few times a second; the page plays them into a stream of its
// own and records that (src/lib/meeting-recorder/mac-audio.ts).
//
// The device the tap is read through holds the tap and nothing else. It used
// to hold the Mac's output too, and took two things from it (both measured
// 2026-12-02, the first on the recording of a real meeting):
// - Its rate. The tap's format says 48,000 samples a second whatever the
//   output runs at, but a device that holds the output delivers at the
//   output's rate. Bluetooth earbuds drop to 16,000 when a call opens their
//   microphone: read as 48,000, the meeting played three times too fast, with
//   two thirds of the track silence.
// - Its inputs, handed over before the tap's sound: six channels from a Studio
//   Display once any app runs a call's voice processing, which the app then
//   recorded in the meeting's place.
// A device with only the tap delivers the tap's 48,000 a second whatever the
// output does (earbuds in music and in call mode, an output at 44,100, the
// output moving to another device) and hands over the tap's buffer alone. The
// rate is still read from that device and followed, and the tap's buffers are
// still taken from the end, so neither is trusted blindly again.
//
// A refused tap does not fail: it runs and gives silence. So the answer is
// read before starting (`SystemAudioPermission`), and the page is told
// "refused" instead of being handed a silent recording.

import AudioToolbox
import CoreAudio
import Foundation

final class SystemAudioTap {
    struct Failure: Error {
        /// What failed, for the log and the page's message.
        let detail: String
    }

    /// Sound heard at one rate: 16-bit samples, one channel.
    struct Heard {
        let rate: Double
        var samples: [Int16]
    }

    /// The tap's sound arrives here, not on the audio thread, so it may lock.
    private let queue = DispatchQueue(label: "sh.agent-os.system-audio", qos: .userInitiated)
    /// Starting and stopping, one at a time and never on the main thread: both
    /// wait for macOS, and starting waits for as long as its question to the
    /// person stays open.
    private let control = DispatchQueue(label: "sh.agent-os.system-audio.control", qos: .userInitiated)
    private let lock = NSLock()
    // Under `lock`: read from the main thread, written from `control` and `queue`.
    private var waiting: [Heard] = []
    /// The listening device's samples a second, which is what the sound comes at.
    private var rate: Double = 48_000
    private var on = false
    /// Since the last start: seconds of sound heard, and when it began.
    private var heardSeconds: Double = 0
    private var since: Date?
    // On `control` only.
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var deviceID = AudioObjectID(kAudioObjectUnknown)
    private var procID: AudioDeviceIOProcID?
    private var watching = false
    private var rateWatch: AudioObjectPropertyListenerBlock?

    deinit { close() }

    /// Samples a second the sound comes at now. Each piece `drain` returns says its own.
    var sampleRate: Double {
        lock.lock()
        defer { lock.unlock() }
        return rate
    }

    var running: Bool {
        lock.lock()
        defer { lock.unlock() }
        return on
    }

    /// Starts listening, and returns when it is. Not for the main thread: it
    /// waits while macOS asks the person. Throws when macOS refuses to make
    /// the tap; a person's "Don't Allow" is not that (see the top of this file).
    func start() throws {
        try control.sync {
            guard !running else { return }
            do {
                try open()
                watchOutput()
                set(on: true)
            } catch {
                close()
                throw error
            }
        }
    }

    /// Stops listening. Returns at once; the tap is closed behind it.
    func stop() {
        set(on: false)
        control.async { [weak self] in self?.close() }
    }

    /// The sound since the last call, one piece per rate it was heard at
    /// (usually one): 16-bit samples, one channel, low byte first.
    func drain() -> [(rate: Double, samples: Data)] {
        lock.lock()
        let pieces = waiting
        waiting.removeAll(keepingCapacity: true)
        lock.unlock()
        return pieces.map { piece in (piece.rate, piece.samples.withUnsafeBufferPointer { Data(buffer: $0) }) }
    }

    /// How much sound was heard since the last start, and how long that was.
    /// The two are close while the Mac plays without a break; macOS hands over
    /// nothing while it is quiet. For the log: a recording that sounds wrong
    /// starts here.
    var heardSoFar: (heard: Double, over: Double)? {
        lock.lock()
        defer { lock.unlock() }
        guard let since else { return nil }
        return (heardSeconds, Date().timeIntervalSince(since))
    }

    private func set(on value: Bool) {
        lock.lock()
        on = value
        if value {
            heardSeconds = 0
            since = Date()
        } else {
            waiting.removeAll()
            since = nil
        }
        lock.unlock()
    }

    private func set(rate value: Double) {
        guard value > 0 else { return }
        lock.lock()
        rate = value
        lock.unlock()
    }

    private func deviceRate(_ device: AudioObjectID) -> Double? {
        var value: Float64 = 0
        guard (try? read(device, kAudioDevicePropertyNominalSampleRate, into: &value, "read the listening device's rate")) != nil,
            value > 0
        else { return nil }
        return value
    }

    /// The listening device says when its rate changes. With only the tap in
    /// it, it has not been seen to (see the top of this file); if a macOS ever
    /// does, the pieces are labelled with the new rate instead of the old one.
    private func watchRate(of device: AudioObjectID) {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate, mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            guard let self, self.deviceID == device, let value = self.deviceRate(device) else { return }
            self.set(rate: value)
        }
        guard AudioObjectAddPropertyListenerBlock(device, &address, control, block) == noErr else { return }
        rateWatch = block
    }

    /// The Mac's output changed (headphones in or out): the tap and its
    /// listening device are made again. Tried with earbuds and a display
    /// (2026-12-02): the sound goes on at the same rate on either.
    private func watchOutput() {
        guard !watching else { return }
        watching = true
        for selector in [kAudioHardwarePropertyDefaultOutputDevice, kAudioHardwarePropertyDefaultSystemOutputDevice] {
            var address = AudioObjectPropertyAddress(
                mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
            AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, control) {
                [weak self] _, _ in
                guard let self, self.running else { return }
                self.close()
                do { try self.open() } catch { self.set(on: false) }
            }
        }
    }

    private func open() throws {
        // Everything this Mac plays, left audible, seen by this process only.
        let description = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
        description.uuid = UUID()
        description.name = "Agent OS meeting recording"
        description.isPrivate = true
        description.muteBehavior = .unmuted
        var tap = AudioObjectID(kAudioObjectUnknown)
        try check(AudioHardwareCreateProcessTap(description, &tap), "make the tap")
        tapID = tap

        var format = AudioStreamBasicDescription()
        try read(tap, kAudioTapPropertyFormat, into: &format, "read the tap's format")
        let float = format.mFormatFlags & kAudioFormatFlagIsFloat != 0 && format.mBitsPerChannel == 32
        guard format.mFormatID == kAudioFormatLinearPCM, float, format.mSampleRate > 0, format.mChannelsPerFrame > 0
        else {
            throw Failure(detail: "the tap gives sound in a form this app does not read (\(format.mFormatID), \(format.mBitsPerChannel) bits)")
        }

        // A tap is read through a device made for it, which holds the tap and
        // no other device: not the Mac's output (see the top of this file).
        let listener: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Agent OS meeting recording",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceSubDeviceListKey: [[String: Any]](),
            kAudioAggregateDeviceTapListKey: [
                [kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: description.uuid.uuidString]
            ],
        ]
        var device = AudioObjectID(kAudioObjectUnknown)
        try check(AudioHardwareCreateAggregateDevice(listener as CFDictionary, &device), "make the listening device")
        deviceID = device
        // The sound comes at this device's rate, whatever the tap's format says.
        set(rate: deviceRate(device) ?? format.mSampleRate)
        watchRate(of: device)

        let channels = Int(format.mChannelsPerFrame)
        let apart = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0
        var proc: AudioDeviceIOProcID?
        let status = AudioDeviceCreateIOProcIDWithBlock(&proc, device, queue) { [weak self] _, input, _, _, _ in
            self?.take(input, channels: channels, apart: apart)
        }
        try check(status, "listen to the tap")
        procID = proc
        try check(AudioDeviceStart(device, proc), "start listening")
    }

    private func close() {
        if deviceID != kAudioObjectUnknown {
            if let rateWatch {
                var address = AudioObjectPropertyAddress(
                    mSelector: kAudioDevicePropertyNominalSampleRate, mScope: kAudioObjectPropertyScopeGlobal,
                    mElement: kAudioObjectPropertyElementMain)
                AudioObjectRemovePropertyListenerBlock(deviceID, &address, control, rateWatch)
            }
            if let procID {
                AudioDeviceStop(deviceID, procID)
                AudioDeviceDestroyIOProcID(deviceID, procID)
            }
            AudioHardwareDestroyAggregateDevice(deviceID)
        }
        if tapID != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tapID) }
        procID = nil
        rateWatch = nil
        deviceID = AudioObjectID(kAudioObjectUnknown)
        tapID = AudioObjectID(kAudioObjectUnknown)
    }

    /// One delivery of sound: every channel folded into one, as 16-bit samples.
    ///
    /// The tap's buffers are the last ones. A listening device that also holds
    /// another device hands that one's inputs over first (a Studio Display's
    /// six channels while a call's voice processing runs, measured
    /// 2026-12-02), and reading the first buffer records them instead of the
    /// meeting. This one holds only the tap, so there is one buffer; the end is
    /// read all the same.
    private func take(_ input: UnsafePointer<AudioBufferList>, channels: Int, apart: Bool) {
        let all = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        let buffers = Array(all.suffix(apart ? max(1, channels) : 1))
        guard let first = buffers.first, let firstData = first.mData else { return }
        let size = MemoryLayout<Float32>.size
        // Channels apart: one buffer each. Together: one buffer, a sample of each
        // in turn, as many as the buffer says it holds.
        let perFrame = apart ? 1 : Int(first.mNumberChannels > 0 ? first.mNumberChannels : UInt32(max(1, channels)))
        let frames = Int(first.mDataByteSize) / (size * perFrame)
        guard frames > 0 else { return }
        var mixed = [Int16](repeating: 0, count: frames)
        if apart {
            let sources: [UnsafePointer<Float32>] = buffers.compactMap { buffer in
                guard let data = buffer.mData, Int(buffer.mDataByteSize) >= frames * size else { return nil }
                return UnsafePointer(data.assumingMemoryBound(to: Float32.self))
            }
            guard !sources.isEmpty else { return }
            let share = 1 / Float32(sources.count)
            for frame in 0..<frames {
                var sum: Float32 = 0
                for source in sources { sum += source[frame] }
                mixed[frame] = SystemAudioTap.sample(sum * share)
            }
        } else {
            let source = firstData.assumingMemoryBound(to: Float32.self)
            let share = 1 / Float32(perFrame)
            for frame in 0..<frames {
                var sum: Float32 = 0
                for channel in 0..<perFrame { sum += source[frame * perFrame + channel] }
                mixed[frame] = SystemAudioTap.sample(sum * share)
            }
        }
        lock.lock()
        heardSeconds += Double(frames) / rate
        if let last = waiting.last, last.rate == rate {
            waiting[waiting.count - 1].samples.append(contentsOf: mixed)
        } else {
            waiting.append(Heard(rate: rate, samples: mixed))
        }
        // What is kept when nobody takes it: ten seconds. Older sound goes first.
        var over = waiting.reduce(0) { $0 + $1.samples.count } - Int(rate * 10)
        while over > 0, !waiting.isEmpty {
            if waiting[0].samples.count <= over {
                over -= waiting.removeFirst().samples.count
            } else {
                waiting[0].samples.removeFirst(over)
                over = 0
            }
        }
        lock.unlock()
    }

    private static func sample(_ value: Float32) -> Int16 {
        // NaN compares false both ways, so it is written as silence.
        guard value == value else { return 0 }
        return Int16(max(-1, min(1, value)) * 32_767)
    }

    private func check(_ status: OSStatus, _ what: String) throws {
        guard status != noErr else { return }
        throw Failure(detail: "could not \(what) (Core Audio \(status))")
    }

    private func read<Value>(
        _ object: AudioObjectID, _ selector: AudioObjectPropertySelector, into value: inout Value, _ what: String
    ) throws {
        var address = AudioObjectPropertyAddress(
            mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var size = UInt32(MemoryLayout<Value>.size)
        let status = withUnsafeMutablePointer(to: &value) {
            AudioObjectGetPropertyData(object, &address, 0, nil, &size, $0)
        }
        try check(status, what)
    }
}

/// Whether the person lets this app record what the Mac plays ("System Audio
/// Recording Only" in System Settings).
///
/// macOS has no call an app is given to ask this. The ones used here are the
/// system's own and undocumented (TCC.framework): looked up by name when the
/// app runs, so an macOS without them changes nothing but the answer, which
/// is then "unknown".
enum SystemAudioPermission {
    private typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
    private typealias Request = @convention(c) (CFString, CFDictionary?, @escaping @convention(block) (Bool) -> Void) -> Void

    private static let service = "kTCCServiceAudioCapture" as CFString
    private static let library = dlopen("/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC", RTLD_NOW)

    /// "allowed", "refused", "unasked" (macOS has not put its question yet) or "unknown".
    static func state() -> String {
        guard let library, let symbol = dlsym(library, "TCCAccessPreflight") else { return "unknown" }
        switch unsafeBitCast(symbol, to: Preflight.self)(service, nil) {
        case 0: return "allowed"
        case 1: return "refused"
        default: return "unasked"
        }
    }

    /// Has macOS put its question to the person, and calls back with any answer.
    /// False when it cannot be asked this way.
    static func ask(then done: @escaping () -> Void) -> Bool {
        guard let library, let symbol = dlsym(library, "TCCAccessRequest") else { return false }
        unsafeBitCast(symbol, to: Request.self)(service, nil) { _ in done() }
        return true
    }
}
