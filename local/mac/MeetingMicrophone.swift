import AppKit
import CoreAudio

/// Attribute active microphone clients to the Mac app the person recognizes.
enum MeetingMicrophone {
    private static let knownNames = [
        "us.zoom.xos": "Zoom", "com.microsoft.teams2": "Microsoft Teams", "com.microsoft.teams": "Microsoft Teams",
        "cisco-systems.spark": "Webex", "com.cisco.webexmeetingsapp": "Webex", "com.cisco.webex2": "Webex", "ciscowebexstart": "Webex",
        "com.tinyspeck.slackmacgap": "Slack", "com.apple.facetime": "FaceTime",
        "com.google.chrome": "Google Chrome", "com.brave.browser": "Brave", "com.microsoft.edgemac": "Microsoft Edge",
        "org.mozilla.firefox": "Firefox", "com.apple.safari": "Safari", "company.thebrowser.browser": "Arc",
    ]

    static func appName(bundle: String?, pid: pid_t) -> String? {
        let id = bundle?.lowercased() ?? ""
        if let name = knownNames[id] { return name }
        if let helper = id.range(of: ".helper"), let name = knownNames[String(id[..<helper.lowerBound])] {
            return name
        }
        if id == "com.apple.avconferenced",
           !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.FaceTime").isEmpty {
            return "FaceTime"
        }
        // WebKit gives every embedding app the same GPU bundle ID. Launch Services
        // names the helper for its host (e.g. "Safari Graphics and Media"). Only
        // credit Safari's helper, including while Agent OS is recording alongside it.
        if id == "com.apple.webkit.gpu",
           let name = NSRunningApplication(processIdentifier: pid)?.localizedName,
           name.range(of: #"\bSafari\b"#, options: .regularExpression) != nil {
            return "Safari"
        }
        // Audio may run in a helper that Launch Services doesn't list. For
        // example, Typeless has two clients with the same Electron helper ID
        // but only one is an NSRunningApplication. Both executables live in
        // Typeless.app. Look up their enclosing app so they share one timer.
        guard pid > 0 else { return nil }
        var path = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard proc_pidpath(pid, &path, UInt32(path.count)) > 0,
              let owner = enclosingApp(of: URL(fileURLWithPath: String(cString: path))),
              let hostID = Bundle(url: owner)?.bundleIdentifier,
              hostID != Bundle.main.bundleIdentifier,
              hostID != "sh.agent-os.local", !hostID.hasPrefix("sh.agent-os.local.") else { return nil }
        if let name = knownNames[hostID.lowercased()] { return name }
        // Desktop and menu-bar apps qualify. Background-only services and
        // shared system helpers don't identify a user-facing app of their own.
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: hostID)
        let app = running.first { $0.activationPolicy != .prohibited && $0.bundleURL?.standardizedFileURL == owner }
        return app?.localizedName
    }

    static func enclosingApp(of executable: URL) -> URL? {
        let parts = executable.standardizedFileURL.pathComponents
        guard let end = parts.firstIndex(where: { $0.hasSuffix(".app") }),
              parts.dropFirst(end + 1).first == "Contents" else { return nil }
        return URL(fileURLWithPath: NSString.path(withComponents: Array(parts[...end])), isDirectory: true)
    }

    private static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                                   mElement: kAudioObjectPropertyElementMain)
    }

    private static func word(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32? {
        var property = address(selector)
        var value: UInt32 = 0
        var size = UInt32(MemoryLayout.size(ofValue: value))
        return AudioObjectGetPropertyData(object, &property, 0, nil, &size, &value) == noErr ? value : nil
    }

    private static func bundleID(_ object: AudioObjectID) -> String? {
        var property = address(kAudioProcessPropertyBundleID)
        var value: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout.size(ofValue: value))
        guard AudioObjectGetPropertyData(object, &property, 0, nil, &size, &value) == noErr else { return nil }
        return value?.takeRetainedValue() as String?
    }

    /// Read process activity flags only. No audio device is opened. A failed
    /// listing is unknown, not evidence that the meeting has ended.
    static func activeApps() -> Set<String>? {
        let system = AudioObjectID(kAudioObjectSystemObject)
        var property = address(kAudioHardwarePropertyProcessObjectList)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &property, 0, nil, &size) == noErr else { return nil }
        if size == 0 { return [] }
        var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.stride)
        guard AudioObjectGetPropertyData(system, &property, 0, nil, &size, &objects) == noErr else { return nil }
        var active = Set<String>()
        for object in objects.prefix(Int(size) / MemoryLayout<AudioObjectID>.stride) {
            guard word(object, kAudioProcessPropertyIsRunningInput) == 1,
                  let pid = word(object, kAudioProcessPropertyPID),
                  let name = appName(bundle: bundleID(object), pid: pid_t(bitPattern: pid)) else { continue }
            active.insert(name)
        }
        return active
    }
}

struct MeetingMicIntervals {
    private var since: [String: TimeInterval] = [:]
    private var offered = Set<String>()
    private var previous: TimeInterval?

    mutating func observe(_ active: Set<String>?, at now: TimeInterval) {
        if let previous, now - previous > 5 { since.removeAll() }
        previous = now
        guard let active else { since.removeAll(); return }
        since = since.filter { active.contains($0.key) }
        offered.formIntersection(active)
        for app in active where since[app] == nil { since[app] = now }
    }

    mutating func next(at now: TimeInterval) -> String? {
        let ready = since.filter { now - $0.value >= 10 && !offered.contains($0.key) }
        guard let app = ready.min(by: { ($0.value, $0.key) < ($1.value, $1.key) })?.key else { return nil }
        offered.insert(app)
        return app
    }
}
