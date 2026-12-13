import AppKit

/// Run with the Mac shell's sources: swiftc local/mac/MeetingMicrophone.swift
/// local/mac/tests/MeetingMicIntervalsTests.swift -o /tmp/check-meeting-mic
@main
enum MeetingMicIntervalsTests {
    static func main() {
        var intervals = MeetingMicIntervals()
        func sample(_ apps: Set<String>?, _ second: Int) -> String? {
            intervals.observe(apps, at: Double(second))
            return intervals.next(at: Double(second))
        }

        for second in 0...9 { precondition(sample(["Zoom"], second) == nil) }
        precondition(sample(["Zoom"], 10) == "Zoom")
        for second in 11...90 { precondition(sample(["Zoom"], second) == nil) }
        precondition(sample([], 91) == nil)
        for second in 92...101 { precondition(sample(["Zoom"], second) == nil) }
        precondition(sample(["Zoom"], 102) == "Zoom")

        intervals = MeetingMicIntervals()
        for second in 0...8 { precondition(sample(["Slack"], second) == nil) }
        for second in 9...17 { precondition(sample(["Safari"], second) == nil) }
        precondition(sample(nil, 18) == nil)
        for second in 19...28 { precondition(sample(["Safari"], second) == nil) }
        precondition(sample(["Safari"], 29) == "Safari")

        intervals = MeetingMicIntervals()
        for second in 0...9 { precondition(sample(["Zoom", "Slack"], second) == nil) }
        // The Mac slept or the timer stopped. Time without an observation cannot count.
        for second in 100...109 { precondition(sample(["Zoom", "Slack"], second) == nil) }
        precondition(sample(["Zoom", "Slack"], 110) == "Slack")
        precondition(sample(["Zoom", "Slack"], 111) == "Zoom")

        precondition(MeetingMicrophone.appName(bundle: "com.google.Chrome.helper", pid: 0) == "Google Chrome")
        precondition(MeetingMicrophone.appName(bundle: "com.microsoft.teams2.helper", pid: 0) == "Microsoft Teams")
        precondition(MeetingMicrophone.appName(bundle: "sh.agent-os.local", pid: 0) == nil)
        precondition(MeetingMicrophone.appName(bundle: "com.apple.WebKit.GPU", pid: 0) == nil)
        let typeless = URL(fileURLWithPath: "/Applications/Typeless.app", isDirectory: true)
        for binary in ["Contents/MacOS/Typeless",
                       "Contents/Frameworks/Typeless Helper.app/Contents/MacOS/Typeless Helper",
                       "Contents/Resources/audio-worker"] {
            precondition(MeetingMicrophone.enclosingApp(of: typeless.appendingPathComponent(binary)) == typeless)
        }
        precondition(MeetingMicrophone.enclosingApp(of: URL(fileURLWithPath: "/usr/libexec/coreaudiod")) == nil)
        // On a Mac desktop, exercise the live lookup without opening a microphone.
        // Finder has no entry in the conferencing-app name table. Typeless may
        // also be running, including an Electron audio helper with its own ID.
        for id in ["com.apple.finder", "now.typeless.desktop", "now.typeless.desktop.helper"] {
            for app in NSRunningApplication.runningApplications(withBundleIdentifier: id) {
                let expected = id == "com.apple.finder" ? app.localizedName : "Typeless"
                precondition(expected != nil)
                precondition(MeetingMicrophone.appName(bundle: id, pid: app.processIdentifier) == expected)
                precondition(MeetingMicrophone.appName(bundle: nil, pid: app.processIdentifier) == expected)
            }
        }
        print("Meeting microphone interval and app checks passed")
    }
}
