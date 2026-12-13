// Agent OS for Mac: the thin shell around the local edition.
//
// It starts the whole app in one Linux VM on macOS's own virtualization
// (the `agentos-vm` tool packed inside this app, see local/mac/vm), shows the
// web app in its windows (AppWindow.swift), sits in the menu bar, keeps the
// Mac awake while it runs, and shuts the VM down cleanly when it quits.
// Everything else is the same web app as the cloud. No Docker.

import AVFoundation
import Cocoa
import Sparkle
import WebKit

let webPort = 3110
let appURL = URL(string: "http://127.0.0.1:\(webPort)")!
/// How the VM tool starts a line that says how far a download is (Release.swift).
let setupPrefix = "SETUP "
/// How it starts a line about an update it is installing (Main.swift):
/// `UPDATE {"phase":"restarting"|"applying"|"undoing"}`.
let updatePrefix = "UPDATE "
/// How it starts the line it says before restarting itself at a new size
/// (Sizing.swift): `RESTART {"reason":"size","cpus":6,"memoryGb":12}`.
let restartPrefix = "RESTART "
/// How it starts a question to ask on this Mac about using it from other
/// devices (RemoteAccess.swift): `REMOTE {"ask":{...}}` (RemotePrompt.swift).
let remotePrefix = "REMOTE {"
/// How many seconds the last ordinary start took (StartProgress.estimate).
let startSecondsKey = "AgentOSStartSeconds"

enum RunState {
    case starting, running, stopping, stopped
    case failed(String)

    var label: String {
        switch self {
        case .starting: return "Starting…"
        case .running: return "Running"
        case .stopping: return "Stopping…"
        case .stopped: return "Stopped"
        case .failed: return "Needs attention"
        }
    }
}

/// The name the page reaches the window by (see `windowScript`).
let windowChannel = "agentOSWindow"
/// The ports on this Mac that are Agent OS itself: the web app, sign-in and
/// data, and the agent computer. Any other port on this Mac is a program, most
/// often a server an agent started, which the VM tool makes reachable here at
/// the same address (vm/Sources/agentos-vm/Preview.swift). A link to one opens
/// in the Mac's own browser, never in the app's place.
let appPorts: Set<Int> = [webPort, 55331, 8190]
/// What a web view with no page says it shows.
let blankPage = URL(string: "about:blank")!
/// The two copies a window shows, one at a time (Places.swift): this Mac's,
/// and Agent OS Cloud. A developer can point the second at a preview with
/// `AGENT_OS_CLOUD_URL`.
let places = Places(
    mac: appURL,
    cloud: Places.cloudAddress(
        environment: ProcessInfo.processInfo.environment["AGENT_OS_CLOUD_URL"],
        built: Bundle.main.object(forInfoDictionaryKey: "AgentOSCloud") as? String),
    appPorts: appPorts)

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private var statusItem: NSStatusItem!
    private var stateMenuItem: NSMenuItem!
    private var awakeMenuItem: NSMenuItem!
    /// The windows (AppWindow.swift): each shows this Mac's copy or Agent OS
    /// Cloud, by itself. On screen, or closed to the menu bar.
    private var windows: [AppWindow] = []
    /// The one the person used last: what the menus act on while none has
    /// the keyboard.
    private weak var lastUsed: AppWindow?
    /// Windows closed for good, until the close is over and the files they
    /// were saving are there (`ended`).
    private var finishing: [AppWindow] = []
    /// The last press of the mouse, to move a window with when its page asks.
    private(set) var lastPress: NSEvent?
    private var pressWatch: Any?
    private var awakeToken: NSObjectProtocol?
    /// Replaces this app with a newer one (Sparkle). The images have their
    /// own updater (the panel in Settings); this is for the app around them.
    /// Only in a build that says where updates are announced and the key they
    /// are signed with (build.sh): a development copy has neither.
    private var appUpdater: SPUStandardUpdaterController?
    /// The VM, while it runs: the `agentos-vm` process.
    private var vm: Process?
    /// Its input: the answers to what it asked on this Mac (RemotePrompt.swift).
    private var vmInput: FileHandle?
    private let remotePrompts = RemotePrompts()
    /// What it last said, for the menu while starting and for an error.
    private var vmLines: [String] = []
    /// How far this start is (StartProgress.steps), for the windows meanwhile.
    private(set) var startSteps = 0
    /// When an ordinary start began: how long it took is what the window
    /// says the next one usually takes. Not a first launch, an update or a
    /// restart at a new size, which take longer.
    private(set) var startedAt: Date?
    private var quitting = false
    /// The window a first launch shows while it downloads and unpacks.
    private var setupWindow: NSWindow?
    private var setupBar: NSProgressIndicator?
    private var setupDetail: NSTextField?
    private var setupTitle: NSTextField?
    private var setupNote: NSTextField?
    /// The VM tool is restarting itself: into a new version (or back out of
    /// one), or at a new size. What the small window says meanwhile.
    private var restarting: (title: String, note: String)?
    /// What this Mac plays, while a page records a meeting (SystemAudio.swift).
    private let systemAudio = SystemAudioTap()
    /// Hands the pages what the tap has heard, ten times a second.
    private var audioTimer: Timer?
    /// A page asked for the sound and macOS has not answered yet.
    private var audioStarting = false
    /// The windows whose pages asked for the sound: one tap, heard by each.
    private var audioListeners: [AppWindow] = []
    private let meetingPrompts = MeetingPrompts()
    private let meetingCaptureWindow = MeetingCaptureWindow()
    /// The Inbox's notifications as macOS notifications, and the unread
    /// count on the Dock icon (Notifications.swift).
    private(set) lazy var inboxNotifications = InboxNotifications(app: self)
    /// The window the meeting card speaks for (`settleMeetingCard`).
    private weak var meetingOwner: AppWindow?
    private(set) var state: RunState = .stopped {
        didSet {
            switch state {
            case .running: break
            default:
                // This Mac's page ends with its VM. The cloud's page does not:
                // it goes on recording a meeting while this Mac restarts.
                for window in windows where window.place == .mac {
                    dropMeetingPrompt(of: window)
                    window.macWentDown()
                }
            }
            refreshStatus()
        }
    }

    // MARK: Launch

    func applicationDidFinishLaunching(_ notification: Notification) {
        // An answer written to a VM tool that has just ended must not end this app.
        signal(SIGPIPE, SIG_IGN)
        remotePrompts.answer = { [weak self] line in
            try? self?.vmInput?.write(contentsOf: Data((line + "\n").utf8))
        }
        meetingPrompts.send = { [weak self] detail in
            guard let self, let owner = meetingOwner else { return }
            if detail["action"] == "start", let window = owner.window, let title = meetingPrompts.startingTitle {
                meetingCaptureWindow.begin(in: window, title: title, emma: meetingPrompts.showsEmma)
            }
            owner.tellPage("agent-os:meeting-prompt", detail)
            if detail["action"] == "open" || detail["action"] == "stop" { owner.show() }
        }
        meetingPrompts.readLevel = { [weak self] id, reply in
            guard let view = self?.meetingOwner?.webView, places.page(view.url) != nil else { reply(0); return }
            view.callAsyncJavaScript("return window.agentOSMeetingLevel?.(id) ?? 0",
                                     arguments: ["id": id], in: nil, in: .page) { result in
                let level = (try? result.get()) as? NSNumber
                reply(level?.doubleValue ?? 0)
            }
        }
        // The microphone is one: a page in any window that holds it has it.
        meetingPrompts.usingMicrophone = { [weak self] in
            self?.windows.contains { $0.webView.map { $0.microphoneCaptureState != .none } ?? false } ?? false
        }
        pressWatch = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            self?.lastPress = event
            return event
        }
        // Before the VM: an app that cannot start its VM may be fixed by the
        // next app, so it must still be able to fetch it.
        if let feed = Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") as? String, !feed.isEmpty {
            appUpdater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
        }
        // Before launching ends: a click on a banner that opened the app comes then.
        inboxNotifications.start()
        buildMainMenu()
        buildStatusItem()
        keepAwake(true)
        // The windows the app had when it was last quit, each on its copy.
        for kept in Self.keptWindows() {
            windows.append(AppWindow(app: self, slot: kept.slot, place: kept.place))
        }
        start()
        // The windows open at once: the cloud needs nothing from this Mac's
        // VM, and this Mac's copy says how far its start is until it is up.
        // A first launch shows its own small window instead.
        for window in windows where window.place == .cloud || setupWindow == nil { window.show() }
    }

    /// Everything the VM keeps: the kernel, images, disks, this Mac's secrets.
    var home: URL {
        if let override = ProcessInfo.processInfo.environment["AGENT_OS_HOME"], !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        // The real app's folder is "Agent OS"; a development copy has one of
        // its own name, so it never opens on the real data (DataFolder).
        let folder = DataFolder.name(
            identifier: Bundle.main.bundleIdentifier,
            appName: Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String)
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(folder, isDirectory: true)
    }

    // MARK: The VM

    /// Where a first launch gets the kernel and the images from: a release
    /// (local/mac/release.sh), named by a web address or a folder. One packed
    /// inside the app wins over the address the app was built with; a
    /// developer's own choice wins over both.
    private var release: String? {
        if let chosen = ProcessInfo.processInfo.environment["AGENT_OS_RELEASE"], !chosen.isEmpty { return chosen }
        if let packed = Bundle.main.resourceURL?.appendingPathComponent("release/release.json"),
           FileManager.default.fileExists(atPath: packed.path) {
            return packed.path
        }
        if let address = Bundle.main.object(forInfoDictionaryKey: "AgentOSRelease") as? String, !address.isEmpty {
            return address
        }
        return nil
    }

    /// Where newer releases are looked for: the address the app was built
    /// with. A release packed inside the app is where a first launch gets its
    /// files, and never changes, so it is not where updates come from.
    private var updates: String? {
        if let chosen = ProcessInfo.processInfo.environment["AGENT_OS_UPDATES"], !chosen.isEmpty { return chosen }
        if let address = Bundle.main.object(forInfoDictionaryKey: "AgentOSRelease") as? String, !address.isEmpty {
            return address
        }
        return nil
    }

    /// The public half of the key release lists are signed with (ReleaseKey.swift).
    private var releaseKey: String? {
        if let chosen = ProcessInfo.processInfo.environment["AGENT_OS_RELEASE_KEY"], !chosen.isEmpty { return chosen }
        if let key = Bundle.main.object(forInfoDictionaryKey: "AgentOSReleaseKey") as? String, !key.isEmpty { return key }
        return nil
    }

    private func start() {
        guard vm == nil else { return }
        guard let tool = Bundle.main.url(forAuxiliaryExecutable: "agentos-vm") else {
            fail("Agent OS is missing a part of itself (agentos-vm). Build it again with local/mac/build.sh.")
            return
        }
        let release = self.release
        let firstLaunch = !FileManager.default.fileExists(atPath: home.appendingPathComponent("vmlinux").path)
        // A development build knows no release: its folder is filled by local/mac/dev.sh.
        if firstLaunch, release == nil {
            fail("Agent OS has not been set up on this Mac yet.\n\nIts folder has no Linux kernel:\n\(home.path)\n\nSee local/mac/vm/README.md.")
            return
        }
        vmLines = []
        startSteps = 0
        // A preloaded Mac already has its kernel, but still unpacks its images
        // and creates the database on the first boot. Time ordinary boots only.
        let databaseExists = FileManager.default.fileExists(atPath: home.appendingPathComponent("data/db.ext4").path)
        startedAt = !firstLaunch && databaseExists ? Date() : nil
        state = .starting
        // A first launch downloads for minutes: say so from the first second.
        if firstLaunch { showSetup(detail: macText("Getting ready…", ja: "準備しています…", zh: "正在准备…")) }

        let process = Process()
        process.executableURL = tool
        var arguments = ["up", "--home", home.path] + (release.map { ["--release", $0] } ?? [])
        if let updates { arguments += ["--updates", updates] }
        if let releaseKey { arguments += ["--release-key", releaseKey] }
        if let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
            arguments += ["--app-version", version]
        }
        // Quit stops the VM. An app that is force-quit or crashes cannot, so
        // the tool watches for this app to end and then stops by itself: a
        // VM with no window and no menu bar icon is one nobody can stop.
        arguments += ["--stop-with", String(ProcessInfo.processInfo.processIdentifier)]
        process.arguments = arguments
        // An app opened from the Finder gets a bare PATH. Codex and Claude Code live in these.
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:" + (environment["PATH"] ?? "")
        // The cloud the window shows: this Mac's web app shares files there (free sharing).
        environment["AGENT_OS_CLOUD_URL"] = places.origin(of: .cloud)
        process.environment = environment
        let pipe = Pipe()
        process.standardOutput = FileHandle.nullDevice
        process.standardError = pipe
        let input = Pipe()
        process.standardInput = input
        // The tool says what it is doing, one line at a time.
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            guard !text.isEmpty else { return }
            DispatchQueue.main.async { self?.heard(text) }
        }
        process.terminationHandler = { [weak self] finished in
            pipe.fileHandleForReading.readabilityHandler = nil
            DispatchQueue.main.async { self?.vmEnded(status: finished.terminationStatus) }
        }
        do {
            try process.run()
            vm = process
            vmInput = input.fileHandleForWriting
        } catch {
            fail("The VM could not be started: \(error.localizedDescription)")
        }
    }

    /// What the VM tool said, kept in its folder so a failed start can be read
    /// after the alert is gone (and sent along when someone asks for help).
    private func record(_ text: String) {
        let url = home.appendingPathComponent("logs/agentos-vm.log")
        let stamped = Data(text.split(separator: "\n", omittingEmptySubsequences: true)
            // Not for the log: a library's chatter, and the progress bar's numbers (twice a second).
            .filter { !$0.contains("EventLoop") && !$0.hasPrefix(setupPrefix) }
            .map { "\(ISO8601DateFormatter().string(from: Date())) \($0)\n" }
            .joined().utf8)
        if let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile()
            handle.write(stamped)
            try? handle.close()
        } else {
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? stamped.write(to: url)
        }
    }

    private func heard(_ text: String) {
        record(text)
        for line in text.split(separator: "\n").map(String.init) where !line.contains("EventLoop") {
            if line.hasPrefix(remotePrefix) {
                remotePrompts.heard(String(line.dropFirst("REMOTE ".count)))
                continue
            }
            if line.hasPrefix(setupPrefix) {
                // How far the download is: {"done": bytes, "total": bytes}.
                // Shown as a percentage, not in gigabytes: the person needs
                // to see how far along it is, and a size reads as a cost.
                if let numbers = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(setupPrefix.count).utf8))
                    as? [String: Double], let done = numbers["done"], let total = numbers["total"], total > 0 {
                    let fraction = min(1, max(0, done / total))
                    let percent = Int(fraction * 100)
                    showSetup(
                        detail: macText("Downloading… \(percent)%", ja: "ダウンロードしています… \(percent)%", zh: "正在下载… \(percent)%"),
                        fraction: fraction)
                }
                continue
            }
            if line.hasPrefix(updatePrefix) {
                // The tool is restarting itself to install a new version, or
                // to put the old one back. The web app is gone meanwhile: say
                // what is happening in its place.
                let phase = (try? JSONSerialization.jsonObject(with: Data(line.dropFirst(updatePrefix.count).utf8))
                    as? [String: Any])?["phase"] as? String
                let text = (
                    title: macText("Updating Agent OS", ja: "Agent OS を更新しています", zh: "正在更新 Agent OS"),
                    note: macText(
                        "Your chats, files and agents are kept. This takes about a minute.",
                        ja: "チャット、ファイル、エージェントはそのまま残ります。1 分ほどかかります。",
                        zh: "聊天、文件和智能体都会保留。大约需要一分钟。"))
                restarting = text
                startSteps = 0
                startedAt = nil
                state = .starting
                // A window on the cloud stays: its page does not need this Mac's VM.
                hideMacWindows()
                showSetup(
                    detail: phase == "undoing"
                        ? macText("Going back to the version you had…", ja: "以前のバージョンに戻しています…", zh: "正在恢复到之前的版本…")
                        : macText("Installing…", ja: "インストールしています…", zh: "正在安装…"),
                    title: text.title, note: text.note)
                continue
            }
            if line.hasPrefix(restartPrefix) {
                // The person picked a new size in Settings and asked to restart.
                let size = (try? JSONSerialization.jsonObject(with: Data(line.dropFirst(restartPrefix.count).utf8))
                    as? [String: Any]) ?? [:]
                let detail = (size["cpus"] as? Int).flatMap { cpus in
                    (size["memoryGb"] as? Int).map { memory in
                        macText(
                            "Starting with \(cpus) processors and \(memory) GB of memory…",
                            ja: "プロセッサ \(cpus) 個、メモリ \(memory) GB で起動しています…",
                            zh: "正在以 \(cpus) 个处理器和 \(memory) GB 内存启动…")
                    }
                } ?? macText("Starting again…", ja: "もう一度起動しています…", zh: "正在重新启动…")
                let text = (
                    title: macText("Restarting Agent OS", ja: "Agent OS を再起動しています", zh: "正在重启 Agent OS"),
                    note: macText(
                        "Your chats, files and agents are kept. This takes about half a minute.",
                        ja: "チャット、ファイル、エージェントはそのまま残ります。30 秒ほどかかります。",
                        zh: "聊天、文件和智能体都会保留。大约需要半分钟。"))
                restarting = text
                startSteps = 0
                startedAt = nil
                state = .starting
                hideMacWindows()
                showSetup(detail: detail, title: text.title, note: text.note)
                continue
            }
            vmLines.append(line)
            let steps = max(startSteps, StartProgress.stepsDone([line]))
            if steps != startSteps {
                startSteps = steps
                windows.forEach { $0.updateWaiting() }
            }
            if line.hasPrefix("Agent OS is running") {
                if let startedAt {
                    UserDefaults.standard.set(Date().timeIntervalSince(startedAt), forKey: startSecondsKey)
                }
                startedAt = nil
                state = .running
                closeSetup()
                let restarted = restarting != nil
                restarting = nil
                // A window on the cloud stays as it is: this Mac's copy
                // comes up behind it.
                macCameUp(restarted: restarted)
            } else if setupWindow != nil, !line.hasPrefix("Downloaded ") || line.hasPrefix("Downloaded Agent OS") {
                // After the download: unpacking the images, then starting
                // them, in this Mac's language (StartProgress.detail).
                if let detail = StartProgress.detail(after: line) {
                    if let restarting {
                        showSetup(detail: detail, title: restarting.title, note: restarting.note)
                    } else {
                        showSetup(detail: detail)
                    }
                }
            }
        }
        if vmLines.count > 200 { vmLines.removeFirst(vmLines.count - 200) }
        refreshStatus()
    }

    // MARK: First launch

    /// A small window for the minutes before the app itself can be shown: the
    /// download with a bar that fills, then the steps after it with one that
    /// only moves.
    private func showSetup(
        detail: String, fraction: Double? = nil,
        title heading: String = macText("Setting up Agent OS", ja: "Agent OS をセットアップしています", zh: "正在设置 Agent OS"),
        note text: String = macText(
            "This happens once. It needs the internet and a few minutes.",
            ja: "最初の 1 回だけです。インターネット接続が必要で、数分かかります。",
            zh: "只需进行一次。需要联网，几分钟即可完成。")
    ) {
        if setupWindow == nil {
            let win = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 460, height: 150),
                styleMask: [.titled, .miniaturizable], backing: .buffered, defer: false)
            win.title = "Agent OS"
            win.isReleasedWhenClosed = false
            let content = NSView(frame: win.contentRect(forFrameRect: win.frame))
            let title = NSTextField(labelWithString: heading)
            title.font = .boldSystemFont(ofSize: 15)
            title.frame = NSRect(x: 24, y: 104, width: 412, height: 22)
            let note = NSTextField(labelWithString: text)
            note.textColor = .secondaryLabelColor
            note.frame = NSRect(x: 24, y: 80, width: 412, height: 18)
            let bar = NSProgressIndicator(frame: NSRect(x: 24, y: 52, width: 412, height: 16))
            bar.style = .bar
            bar.minValue = 0
            bar.maxValue = 1
            let label = NSTextField(labelWithString: "")
            label.textColor = .secondaryLabelColor
            label.lineBreakMode = .byTruncatingTail
            label.frame = NSRect(x: 24, y: 24, width: 412, height: 18)
            for view in [title, note, bar, label] as [NSView] { content.addSubview(view) }
            win.contentView = content
            win.center()
            setupWindow = win
            setupBar = bar
            setupDetail = label
            setupTitle = title
            setupNote = note
            NSApp.activate(ignoringOtherApps: true)
            win.makeKeyAndOrderFront(nil)
        }
        setupTitle?.stringValue = heading
        setupNote?.stringValue = text
        setupDetail?.stringValue = detail
        if let fraction {
            setupBar?.stopAnimation(nil)
            setupBar?.isIndeterminate = false
            setupBar?.doubleValue = min(1, max(0, fraction))
        } else {
            setupBar?.isIndeterminate = true
            setupBar?.startAnimation(nil)
        }
    }

    private func closeSetup() {
        setupWindow?.orderOut(nil)
        setupWindow = nil
        setupBar = nil
        setupDetail = nil
        setupTitle = nil
        setupNote = nil
    }

    private func vmEnded(status: Int32) {
        vm = nil
        vmInput = nil
        remotePrompts.closeAll()
        closeSetup()
        record("(the VM tool ended with status \(status))\n")
        if quitting || status == 0 {
            state = .stopped
            return
        }
        if case .stopping = state {
            state = .stopped
            return
        }
        let ports = vmLines.last { $0.hasPrefix("PORTS IN USE") }
        if let ports {
            fail("Another program on this Mac is using a port Agent OS needs (\(ports.dropFirst("PORTS IN USE: ".count))).\n\nQuit that program, then choose Start Again.")
        } else {
            let tail = vmLines.suffix(8).joined(separator: "\n")
            fail(tail.isEmpty ? "The VM stopped." : tail)
        }
    }

    private func fail(_ message: String) {
        closeSetup()
        state = .failed(message)
        // The windows on this Mac's copy say it, on the page for a start
        // that failed. With none, an alert does.
        guard let first = window(on: .mac) else {
            alert("Agent OS could not start", message)
            return
        }
        for window in windows where window.place == .mac && window !== first { window.show(front: false) }
        first.show()
    }

    /// Ask the VM to shut down and wait for it: the database must close its files.
    private func stop(then done: @escaping () -> Void) {
        guard let process = vm, process.isRunning else {
            state = .stopped
            done()
            return
        }
        state = .stopping
        process.terminate()  // TERM: the tool stops the VM cleanly, then exits
        DispatchQueue.global().async {
            // A clean shutdown takes a few seconds. Past a minute, stop waiting.
            let deadline = Date().addingTimeInterval(60)
            while process.isRunning, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
            DispatchQueue.main.async { done() }
        }
    }

    /// Starts this Mac's copy if it stopped or could not start: a window
    /// that turns to it shows how far the start is.
    func startIfDown() {
        switch state {
        case .stopped, .failed: start()
        default: break
        }
    }

    /// The copy can be shown: the cloud always, this Mac's while its VM runs.
    func isUp(_ copy: Place) -> Bool {
        if copy == .cloud { return true }
        if case .running = state { return true }
        return false
    }

    /// This Mac's VM as a page is told it (MacComputerList.swift).
    var macRun: String {
        switch state {
        case .running: return "running"
        case .starting: return "starting"
        case .stopping, .stopped, .failed: return "stopped"
        }
    }

    /// The Agent OS mark the build put in the app (build.sh), for the page
    /// below. A copy without it shows the page without it.
    private lazy var startMark: Data? = Bundle.main.url(forResource: "AgentOSMark", withExtension: "svg")
        .flatMap { try? Data(contentsOf: $0) }

    /// The page this Mac's copy shows until its VM is up: the steps of the
    /// start as they finish, or that it stopped or could not start.
    func waitingPage() -> String {
        switch state {
        case .failed(let error):
            return StartProgress.recovery(error: error, cloud: places.firstPage(of: .cloud), mark: startMark)
        case .stopping:
            return StartProgress.message(
                macText("Stopping Agent OS on this Mac…", ja: "この Mac の Agent OS を停止しています…", zh: "正在停止此 Mac 上的 Agent OS…"),
                mark: startMark)
        case .stopped:
            return StartProgress.recovery(error: nil, cloud: places.firstPage(of: .cloud), mark: startMark)
        case .starting, .running:
            let estimate = startedAt != nil
                ? StartProgress.estimate(lastSeconds: UserDefaults.standard.object(forKey: startSecondsKey) as? Double)
                : nil
            return StartProgress.page(stepsDone: startSteps, estimate: estimate, mark: startMark)
        }
    }

    // MARK: Windows

    /// More than a person lays out on a screen: a page that asks for windows
    /// in a loop stops here.
    static let mostWindows = 8
    /// The windows to open at the next launch: `slot:place` for each, the one
    /// used last at the end.
    private static let windowsKey = "AgentOSWindows"

    /// The windows the app had when it was last quit. An app from before it
    /// kept more than one leaves only the copy its window showed.
    private static func keptWindows() -> [(slot: Int, place: Place)] {
        var slots = Set<Int>()
        let kept = (UserDefaults.standard.stringArray(forKey: windowsKey) ?? []).compactMap { entry -> (slot: Int, place: Place)? in
            let parts = entry.split(separator: ":").map(String.init)
            guard parts.count == 2, let slot = Int(parts[0]), (0..<mostWindows).contains(slot),
                  let place = Place(rawValue: parts[1]), slots.insert(slot).inserted else { return nil }
            return (slot, place)
        }
        if !kept.isEmpty { return kept }
        return [(0, Place(rawValue: UserDefaults.standard.string(forKey: "AgentOSPlace") ?? "") ?? .mac)]
    }

    /// Keeps the windows for the next launch: each one's slot (its frame's
    /// name) and the copy the person chose for it.
    func rememberWindows() {
        let ordered = windows.filter { $0 !== lastUsed } + windows.filter { $0 === lastUsed }
        UserDefaults.standard.set(ordered.map { "\($0.slot):\($0.chosenPlace.rawValue)" }, forKey: Self.windowsKey)
    }

    /// The window the menus act on: the one with the keyboard, else the one
    /// the person used last.
    /// Every window, on screen or closed to the menu bar.
    var allWindows: [AppWindow] { windows }

    /// The window with the keyboard, if it is one of these.
    var frontWindow: AppWindow? {
        guard let key = NSApp.keyWindow else { return nil }
        return windows.first { $0.window === key }
    }

    private var current: AppWindow? {
        if let key = NSApp.keyWindow, let window = windows.first(where: { $0.window === key }) { return window }
        return lastUsed ?? windows.last
    }

    /// A window for this copy: the current one if it shows it, else one on
    /// screen, else a hidden one. A window that fell back to this Mac from a
    /// cloud it could not reach is still the cloud's. `besides`: not that
    /// one. `forPage`: it is to be given a page, so not one that records (a
    /// new page would end the recording).
    func window(on place: Place, besides other: AppWindow? = nil, forPage: Bool = false) -> AppWindow? {
        let fits = windows.filter { window in
            window !== other && (window.place == place || window.chosenPlace == place)
                && !(forPage && window.pageIsRecording())
        }
        if let current, fits.contains(where: { $0 === current }) { return current }
        return fits.last(where: \.isOnScreen) ?? fits.last
    }

    /// This copy in a window of its own, in front: the one that shows it
    /// already, else a new one. The window the person picked it in stays as
    /// it is. From the View menu, the menu bar's menu, the page's computer
    /// menu (`{ place }`) and a link from one copy to the other.
    /// `address`: a page of that copy to show.
    func show(_ place: Place, at address: URL? = nil) {
        if let window = window(on: place, forPage: address != nil) {
            window.bringForward(on: place, at: address)
        } else {
            newWindow(on: place, at: address)
        }
    }

    /// Another window: from the File menu, or asked for by a page
    /// (`{ openWindow: { place, address } }`, see `windowScript`). It opens
    /// beside the others, which stay as they are.
    func newWindow(on place: Place, at address: URL? = nil) {
        guard windows.count < Self.mostWindows else {
            NSSound.beep()
            return
        }
        let taken = Set(windows.map(\.slot))
        let slot = (0..<Self.mostWindows).first { !taken.contains($0) } ?? windows.count
        let window = AppWindow(app: self, slot: slot, place: place, address: address)
        windows.append(window)
        if place == .mac { startIfDown() }
        window.show()
        rememberWindows()
    }

    func used(_ window: AppWindow) {
        guard lastUsed !== window else { return }
        lastUsed = window
        rememberWindows()
    }

    /// Another window of the app is on screen with its top left corner
    /// here: a new one opens a step away, so neither hides the other.
    func hasWindow(at frame: NSRect, besides window: AppWindow) -> Bool {
        windows.contains { other in
            guard other !== window, let there = other.window, there.isVisible else { return false }
            return abs(there.frame.minX - frame.minX) < 4 && abs(there.frame.maxY - frame.maxY) < 4
        }
    }

    /// Closing a window ends it while another is left. The last one is only
    /// hidden: Agent OS goes on in the menu bar, and opens on the page it had.
    func mayEnd(_ window: AppWindow) -> Bool {
        windows.count > 1
    }

    /// A window was closed for good. It is let go of once its close is over,
    /// and one that is still saving a file once the file is there (`savedAll`).
    func ended(_ window: AppWindow, savingFiles: Bool) {
        windows.removeAll { $0 === window }
        inboxNotifications.ended(window)
        finishing.append(window)
        if lastUsed === window { lastUsed = nil }
        rememberWindows()
        if !savingFiles { DispatchQueue.main.async { [weak self] in self?.savedAll(window) } }
    }

    func savedAll(_ window: AppWindow) {
        finishing.removeAll { $0 === window }
    }

    /// An update or a restart of this Mac's VM: the small window says so in
    /// place of the windows on this Mac's copy.
    private func hideMacWindows() {
        for window in windows where window.place == .mac { window.hide() }
    }

    /// This Mac's copy is up: its windows show it. They come to the front,
    /// as the one window always did, unless the person has a window on the
    /// cloud open: then they only come back on screen, and the keyboard
    /// stays where it is.
    private func macCameUp(restarted: Bool) {
        let front = !windows.contains { $0.place != .mac && $0.isOnScreen }
        // The one used last is shown last, and ends in front of the others.
        for window in windows.filter({ $0 !== lastUsed }) + windows.filter({ $0 === lastUsed }) {
            window.macCameUp(restarted: restarted, front: front)
        }
    }

    /// From the menu bar's menu: the window on that copy comes to the front,
    /// or a new one opens on it.
    @objc private func openMac() { show(.mac) }

    @objc private func openCloud() { show(.cloud) }

    /// From the View menu: the same. It is ticked for the copy of the window
    /// in front.
    @objc private func showMac() { show(.mac) }

    @objc private func showCloud() { show(.cloud) }

    /// File → New Window: another one on the copy the window in front shows.
    @objc private func newWindowHere() { newWindow(on: current?.place ?? .mac) }

    @objc private func newWindowOnMac() { newWindow(on: .mac) }

    @objc private func newWindowOnCloud() { newWindow(on: .cloud) }

    @objc private func goBack() { current?.goBack() }

    @objc private func goForward() { current?.goForward() }

    @objc private func reloadPage() { current?.reloadPage() }

    // MARK: The meeting card

    /// A page says what the meeting card should offer or show
    /// (`{ meetingPrompt: … }`). The app has one card (MeetingPrompts.swift)
    /// and each window's page asks for its own, so every window's wish is
    /// kept and one of them is shown (`settleMeetingCard`).
    func meetingPrompt(_ prompt: [String: Any], from window: AppWindow) {
        if prompt["startFinished"] as? Bool == true {
            if meetingOwner === window { meetingCaptureWindow.restore() }
        } else if let notice = prompt["notice"] as? String, let dismiss = prompt["dismiss"] as? String {
            // About a press on the card, so from the window it speaks for.
            guard meetingOwner == nil || meetingOwner === window else { return }
            meetingCaptureWindow.restore()
            meetingPrompts.notice(notice, dismiss: dismiss)
        } else {
            window.meetingConfig = (try? JSONSerialization.data(withJSONObject: prompt)).flatMap {
                try? JSONDecoder().decode(MeetingPromptConfig.self, from: $0)
            }
            settleMeetingCard()
        }
    }

    /// Which window the card speaks for: one whose page records, else the
    /// one it spoke for already, else the one used last among those that
    /// asked. It does not change hands as the person moves between windows:
    /// that would start the card's timing again and offer one meeting twice.
    private func settleMeetingCard() {
        let asking = windows.filter { $0.meetingConfig != nil }
        let recording = asking.filter { $0.meetingConfig?.recordingID != nil }
        let owner: AppWindow?
        if let meetingOwner, recording.contains(where: { $0 === meetingOwner }) {
            owner = meetingOwner
        } else if let first = recording.first {
            owner = first
        } else if let meetingOwner, asking.contains(where: { $0 === meetingOwner }) {
            owner = meetingOwner
        } else {
            owner = asking.first { $0 === lastUsed } ?? asking.last
        }
        let config = owner?.meetingConfig
        if owner !== meetingOwner || config == nil || config?.busy == true { meetingCaptureWindow.restore() }
        meetingOwner = owner
        meetingPrompts.configure(config)
    }

    /// A window's page no longer asks for the card: its page is gone, or
    /// this Mac's VM is.
    private func dropMeetingPrompt(of window: AppWindow) {
        guard window.meetingConfig != nil || meetingOwner === window else { return }
        window.meetingConfig = nil
        if meetingOwner === window { meetingCaptureWindow.restore() }
        settleMeetingCard()
    }

    /// The page a hidden window lent to the card while it started recording
    /// (`MeetingCaptureWindow`) goes back into the window that is shown.
    func restoreMeetingCapture(of window: AppWindow) {
        if meetingOwner == nil || meetingOwner === window { meetingCaptureWindow.restore() }
    }

    /// A window's page is gone (another was loaded, it crashed, the window
    /// was closed): a new page has no recorder, so what the old one asked for
    /// ends with it.
    func pageEnded(in window: AppWindow) {
        dropMeetingPrompt(of: window)
        stopSystemAudio(for: window, tellPage: false)
    }

    /// Back from System Settings, most often: the pages hear what changed there.
    func applicationDidBecomeActive(_ notification: Notification) {
        windows.forEach { $0.tellPermissions() }
    }

    // MARK: A meeting's sound

    /// A page records a meeting and asks for what this Mac plays. It is told
    /// on `window` with `agent-os:mac-audio` events: `started` with the samples
    /// a second, then the sound itself ten times a second (`pcm`: 16-bit
    /// samples, one channel, as base64), and `failed` or `stopped` at the end.
    /// There is one tap: every window whose page asked hears the same sound.
    ///
    /// Starting waits for macOS, which asks the person the first time, so it
    /// happens off the main thread: the windows stay alive behind the question.
    func startSystemAudio(for window: AppWindow) {
        if audioListeners.contains(where: { $0 === window }) {
            // Asked again: told again once it runs, and not before.
            if systemAudio.running { tellAudio(["state": "started", "rate": systemAudio.sampleRate], to: [window]) }
            return
        }
        // A refused tap would run and give silence: said now, not recorded.
        if SystemAudioPermission.state() == "refused" {
            tellAudio(["state": "failed", "reason": "refused", "detail": "the person has not allowed it"], to: [window])
            return
        }
        audioListeners.append(window)
        if systemAudio.running {
            tellAudio(["state": "started", "rate": systemAudio.sampleRate], to: [window])
            return
        }
        guard !audioStarting else { return }
        audioStarting = true
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            var failure: String?
            do {
                try self.systemAudio.start()
            } catch let error as SystemAudioTap.Failure {
                failure = error.detail
            } catch {
                failure = String(describing: error)
            }
            DispatchQueue.main.async { [self] in
                // Every page gave up while macOS was asking: nobody is listening.
                guard self.audioStarting else {
                    self.systemAudio.stop()
                    return
                }
                self.audioStarting = false
                if let failure {
                    NSLog("Agent OS: this Mac's sound is not recorded: %@", failure)
                    let asked = self.audioListeners
                    self.audioListeners = []
                    self.tellAudio(["state": "failed", "detail": failure], to: asked)
                    return
                }
                self.tellAudio(["state": "started", "rate": self.systemAudio.sampleRate], to: self.audioListeners)
                let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.sendAudio() }
                // Common modes: the sound keeps going while a menu is open or the window is resized.
                RunLoop.main.add(timer, forMode: .common)
                self.audioTimer = timer
            }
        }
    }

    /// A page stopped recording, or is gone (a reload, a crash, its window
    /// closed). The tap stops with the last page that was listening.
    func stopSystemAudio(for window: AppWindow, tellPage: Bool = true) {
        guard let at = audioListeners.firstIndex(where: { $0 === window }) else { return }
        audioListeners.remove(at: at)
        if audioListeners.isEmpty { endSystemAudio() }
        if tellPage { tellAudio(["state": "stopped"], to: [window]) }
    }

    /// Nobody is listening any more (or the app is quitting): the tap stops.
    private func endSystemAudio() {
        if let (heard, over) = systemAudio.heardSoFar {
            NSLog("Agent OS: this Mac's sound: %.1f s heard in %.1f s, at %.0f samples a second", heard, over, systemAudio.sampleRate)
        }
        audioListeners = []
        audioStarting = false
        audioTimer?.invalidate()
        audioTimer = nil
        systemAudio.stop()
    }

    private func sendAudio() {
        guard systemAudio.running else {
            // The tap could not be made again after the Mac's output changed.
            let asked = audioListeners
            endSystemAudio()
            tellAudio(["state": "stopped"], to: asked)
            return
        }
        // Each piece with the rate it was heard at: a headset changes its rate mid-call.
        for piece in systemAudio.drain() where !piece.samples.isEmpty {
            // Base64 has no character that ends a string.
            tellAudio(["pcm": piece.samples.base64EncodedString(), "rate": piece.rate], to: audioListeners)
        }
    }

    private func tellAudio(_ detail: [String: Any], to listeners: [AppWindow]) {
        for window in listeners { window.tellPage("agent-os:mac-audio", detail) }
    }

    /// This window's page is being given this Mac's sound, or waits for it.
    func hearsSystemAudio(_ window: AppWindow) -> Bool {
        audioListeners.contains { $0 === window }
    }

    /// Back and Forward in the View menu are grey when the window in front
    /// has no page to go to. This Mac and Agent OS Cloud are ticked by which
    /// one that window shows.
    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        switch menuItem.action {
        case #selector(goBack): return current?.webView?.canGoBack ?? false
        case #selector(goForward): return current?.webView?.canGoForward ?? false
        case #selector(showMac):
            menuItem.state = current?.place == .mac ? .on : .off
            return true
        case #selector(showCloud):
            menuItem.state = current?.place == .cloud ? .on : .off
            return true
        case #selector(newWindowHere), #selector(newWindowOnMac), #selector(newWindowOnCloud):
            return windows.count < Self.mostWindows
        default: return true
        }
    }

    /// A click on the Dock icon opens the window, while it starts too.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openWindow()
        return true
    }

    // MARK: Menus

    private func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "OS"
        statusItem.button?.toolTip = "Agent OS"
        let menu = NSMenu()
        stateMenuItem = NSMenuItem(title: "Agent OS", action: nil, keyEquivalent: "")
        stateMenuItem.isEnabled = false
        menu.addItem(stateMenuItem)
        menu.addItem(.separator())
        menu.addItem(item("Open Agent OS", #selector(openWindow)))
        menu.addItem(item(Place.mac.name, #selector(openMac)))
        menu.addItem(item(Place.cloud.name, #selector(openCloud)))
        menu.addItem(.separator())
        menu.addItem(item("Open in Browser", #selector(openInBrowser)))
        menu.addItem(item("Start Again", #selector(startAgain)))
        menu.addItem(item("Check for Updates…", #selector(checkForUpdates)))
        menu.addItem(.separator())
        awakeMenuItem = item("Keep This Mac Awake", #selector(toggleAwake))
        menu.addItem(awakeMenuItem)
        menu.addItem(.separator())
        menu.addItem(item("Quit Agent OS", #selector(NSApplication.terminate(_:)), target: NSApp))
        statusItem.menu = menu
        refreshStatus()
    }

    private func item(_ title: String, _ action: Selector, target: AnyObject? = nil) -> NSMenuItem {
        let menuItem = NSMenuItem(title: title, action: action, keyEquivalent: "")
        menuItem.target = target ?? self
        return menuItem
    }

    private func refreshStatus() {
        guard stateMenuItem != nil else { return }
        stateMenuItem.title = "Agent OS: \(state.label)"
        // While starting, say what the VM is doing right now.
        if case .starting = state, let doing = vmLines.last { stateMenuItem.title = "Agent OS: \(doing)" }
        switch state {
        case .running: statusItem.button?.title = "OS"
        case .starting, .stopping: statusItem.button?.title = "OS…"
        case .failed: statusItem.button?.title = "OS!"
        case .stopped: statusItem.button?.title = "OS·"
        }
        awakeMenuItem?.state = awakeToken == nil ? .off : .on
    }

    private func buildMainMenu() {
        let main = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Agent OS", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        let updatesItem = NSMenuItem(title: "Check for Updates…", action: #selector(checkForUpdates), keyEquivalent: "")
        updatesItem.target = self
        appMenu.addItem(updatesItem)
        let licencesItem = NSMenuItem(title: "Open-Source Licences", action: #selector(showLicences), keyEquivalent: "")
        licencesItem.target = self
        appMenu.addItem(licencesItem)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Agent OS", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quit Agent OS", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        main.addItem(appMenuItem)

        // Another window, so this Mac's copy and an agent computer in the
        // cloud (or two of those) can be on screen side by side.
        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        for (title, action, key) in [
            ("New Window", #selector(newWindowHere), "n"),
            ("New Window on \(Place.mac.name)", #selector(newWindowOnMac), ""),
            ("New Window on \(Place.cloud.name)", #selector(newWindowOnCloud), ""),
        ] {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
            entry.target = self
            fileMenu.addItem(entry)
        }
        fileMenuItem.submenu = fileMenu
        main.addItem(fileMenuItem)

        // Without an Edit menu, copy and paste do nothing in the web view.
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        main.addItem(editMenuItem)

        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        // The two copies the window in front shows, one at a time.
        for (place, action) in [(Place.mac, #selector(showMac)), (Place.cloud, #selector(showCloud))] {
            let entry = NSMenuItem(title: place.name, action: action, keyEquivalent: "")
            entry.target = self
            viewMenu.addItem(entry)
        }
        viewMenu.addItem(.separator())
        let back = NSMenuItem(title: "Back", action: #selector(goBack), keyEquivalent: "[")
        back.target = self
        viewMenu.addItem(back)
        let forward = NSMenuItem(title: "Forward", action: #selector(goForward), keyEquivalent: "]")
        forward.target = self
        viewMenu.addItem(forward)
        let reload = NSMenuItem(title: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        reload.target = self
        viewMenu.addItem(reload)
        viewMenuItem.submenu = viewMenu
        main.addItem(viewMenuItem)

        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu
        main.addItem(windowMenuItem)

        NSApp.mainMenu = main
        NSApp.windowsMenu = windowMenu
    }

    /// Shows Agent OS: the small window while one is up (a first launch, an
    /// update), else the window used last, which says how far this Mac's
    /// copy is until it is up. A copy that stopped or could not start starts
    /// again.
    @objc private func openWindow() {
        if current?.place == .mac { startIfDown() }
        if let setupWindow {
            NSApp.activate(ignoringOtherApps: true)
            setupWindow.makeKeyAndOrderFront(nil)
        } else if let current {
            current.show()
        } else {
            newWindow(on: .mac)
        }
    }

    /// The copy the window in front shows, in the Mac's own browser: the
    /// page that is open, for the cloud.
    @objc private func openInBrowser() {
        let place = current?.place ?? .mac
        if place == .cloud, let shown = current?.webView?.url, places.page(shown) == .cloud {
            NSWorkspace.shared.open(shown)
        } else {
            NSWorkspace.shared.open(places.firstPage(of: place))
        }
    }

    @objc func startAgain() {
        if case .starting = state { return }
        start()
        // A window on this Mac's copy shows how far the new start is.
        if setupWindow == nil, let window = window(on: .mac) { window.show() }
    }

    /// Whose software Agent OS contains, and under which licences. The list
    /// comes with the release this Mac runs (its `list.json` names the file
    /// among the ones it downloaded). It is opened as a plain text file.
    @objc private func showLicences() {
        let listFile = home.appendingPathComponent("list.json")
        guard let data = try? Data(contentsOf: listFile),
              let list = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let notices = list["notices"] as? [String: Any], let hash = notices["sha256"] as? String,
              FileManager.default.fileExists(atPath: home.appendingPathComponent("blobs/\(hash)").path)
        else {
            alert("Open-Source Licences", "This copy of Agent OS did not come with its licence list. It arrives with the next update.")
            return
        }
        // Under a name a text editor recognises: the stored file is named by its hash.
        let readable = home.appendingPathComponent("NOTICES.txt")
        try? FileManager.default.removeItem(at: readable)
        try? FileManager.default.copyItem(at: home.appendingPathComponent("blobs/\(hash)"), to: readable)
        NSWorkspace.shared.open(readable)
    }

    /// Updates are looked for and installed in the web app, where the version
    /// is shown: Settings → Overview has "Check for updates", which asks this
    /// window for a newer app too (its `checkForUpdates` message).
    /// A newer app, if there is one, in Sparkle's own window (nothing is
    /// shown when there is none), and the panel for the images.
    @objc private func checkForUpdates() {
        checkForNewerApp()
        guard case .running = state else { return }
        // The panel is this Mac's: the cloud updates itself. In the window
        // on this Mac's copy, or a new one.
        show(.mac, at: appURL.appendingPathComponent("settings/overview"))
    }

    /// Sparkle looks for a newer app now instead of at its next turn (every
    /// three hours, build.sh). Its window opens only when there is one.
    func checkForNewerApp() {
        appUpdater?.updater.checkForUpdatesInBackground()
    }

    @objc private func toggleAwake() {
        keepAwake(awakeToken == nil)
    }

    /// While this holds, the Mac does not go to sleep by itself, so agents keep working.
    private func keepAwake(_ on: Bool) {
        if on, awakeToken == nil {
            awakeToken = ProcessInfo.processInfo.beginActivity(
                options: [.idleSystemSleepDisabled], reason: "Agent OS is running agents")
        } else if !on, let token = awakeToken {
            ProcessInfo.processInfo.endActivity(token)
            awakeToken = nil
        }
        refreshStatus()
    }

    // MARK: Quit

    /// Quit shuts the VM down first. Its data is kept.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting || vm == nil { return .terminateNow }
        quitting = true
        windows.forEach { $0.hide() }
        endSystemAudio()
        stop { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    func alert(_ title: String, _ text: String) {
        let box = NSAlert()
        box.messageText = title
        box.informativeText = text
        box.addButton(withTitle: "OK")
        NSApp.activate(ignoringOtherApps: true)
        box.runModal()
    }
}

// The app is more than one file (SystemAudio.swift), so it starts here and not
// with statements at the top of a file, which only a single file may have.
@main
enum AgentOSApp {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        app.run()
    }
}
