// Checks what SystemAudio.swift hears, on this Mac, with the output it has now.
// Run it with local/mac/check-system-audio.sh.
//
// It plays a quiet 440 Hz tone and listens through `SystemAudioTap`, three
// times: as things are, with the microphone open (Bluetooth earbuds drop to
// their call mode then, 16,000 samples a second), and from a program that runs
// a call's voice processing and plays the tone itself (a Studio Display then
// hands a listening device six more channels). Each time the sound has to
// arrive at the rate it is labelled with, and the tone has to read 440 Hz at
// that rate. A recording three times too fast reads 1,320 Hz here.
//
// The program that runs it needs macOS's leave to record this Mac's sound and
// to use the microphone (System Settings → Privacy & Security).

import AVFoundation
import Foundation

let tone = CommandLine.arguments[1]
var failures = 0

/// The strongest tone between 100 and 2,000 Hz, read at `rate`.
func pitch(_ data: Data, _ rate: Double) -> Int {
    let samples = data.withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) }
    guard samples.count > 1_000 else { return 0 }
    var best = (0.0, 0.0)
    for frequency in stride(from: 100.0, through: 2_000.0, by: 10.0) {
        var re = 0.0, im = 0.0
        for (index, value) in samples.enumerated() {
            let angle = 2 * Double.pi * frequency * Double(index) / rate
            re += Double(value) * cos(angle)
            im += Double(value) * sin(angle)
        }
        let power = re * re + im * im
        if power > best.1 { best = (frequency, power) }
    }
    return Int(best.0)
}

func listen(_ tap: SystemAudioTap, _ what: String) {
    Thread.sleep(forTimeInterval: 1)
    _ = tap.drain()
    let from = Date()
    Thread.sleep(forTimeInterval: 2)
    let pieces = tap.drain()
    let took = Date().timeIntervalSince(from)
    guard tap.running, !pieces.isEmpty else {
        print("FAIL  \(what): \(tap.running ? "no sound arrived" : "the tap stopped")")
        failures += 1
        return
    }
    for piece in pieces {
        let arrived = Double(piece.samples.count / 2) / took
        let hertz = pitch(piece.samples, piece.rate)
        // One piece: it has to fill the two seconds. Several (the rate changed): each is judged by its tone.
        let full = pieces.count > 1 || abs(arrived - piece.rate) < piece.rate * 0.05
        let ok = full && abs(hertz - 440) <= 10
        if !ok { failures += 1 }
        print("\(ok ? "ok  " : "FAIL")  \(what): labelled \(Int(piece.rate)), \(Int(arrived)) samples a second, tone at \(hertz) Hz")
    }
}

func play() -> Process {
    let player = Process()
    player.executableURL = URL(fileURLWithPath: "/usr/bin/afplay")
    player.arguments = ["-v", "0.2", tone]
    try? player.run()
    return player
}

print("this Mac's sound: \(SystemAudioPermission.state())")

// 1. As things are, then with the microphone open.
do {
    let player = play()
    Thread.sleep(forTimeInterval: 1)
    let tap = SystemAudioTap()
    try tap.start()
    listen(tap, "as things are")
    let engine = AVAudioEngine()
    engine.inputNode.installTap(onBus: 0, bufferSize: 1_024, format: nil) { _, _ in }
    do {
        try engine.start()
        Thread.sleep(forTimeInterval: 2.5)
        listen(tap, "microphone open")
        engine.stop()
    } catch {
        print("skip  microphone open: \(error.localizedDescription)")
    }
    player.terminate()
    tap.stop()
    Thread.sleep(forTimeInterval: 1)
} catch {
    print("FAIL  could not listen: \(error)")
    failures += 1
}

// 2. A program that runs voice processing and plays the tone itself, as a
// meeting app does. (A tone from another program is turned down to nothing
// while voice processing runs, so it cannot be the test sound.)
do {
    let engine = AVAudioEngine()
    try engine.inputNode.setVoiceProcessingEnabled(true)
    engine.inputNode.installTap(onBus: 0, bufferSize: 1_024, format: nil) { _, _ in }
    let player = AVAudioPlayerNode()
    engine.attach(player)
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: tone))
    let rate = engine.outputNode.inputFormat(forBus: 0).sampleRate
    engine.connect(player, to: engine.mainMixerNode, format: file.processingFormat)
    // One channel out: an output with eight channels refuses the mixer's own layout.
    engine.connect(engine.mainMixerNode, to: engine.outputNode, format: AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1))
    engine.mainMixerNode.outputVolume = 0.5
    engine.prepare()
    try engine.start()
    player.scheduleFile(file, at: nil)
    player.play()
    Thread.sleep(forTimeInterval: 1)
    let tap = SystemAudioTap()
    try tap.start()
    listen(tap, "voice processing, the tone from the same program")
    player.stop()
    engine.stop()
    tap.stop()
    Thread.sleep(forTimeInterval: 0.5)
} catch {
    print("skip  voice processing: \(error.localizedDescription)")
}

print(failures == 0 ? "all good" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
