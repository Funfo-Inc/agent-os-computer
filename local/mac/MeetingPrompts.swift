import AppKit

/// The page supplies the destination and localized copy. Older local web
/// images still supply the original start and stop actions.
struct MeetingPromptConfig: Decodable, Equatable {
    struct Controls: Decodable, Equatable {
        let name, detected, open, start, stop, pause, resume, paused, options, close: String
        let expand, collapse: String?
        let emma: Bool
        let clockOrigin, pausedAt: Double?
    }
    let target, startTitle, consent, record, starting, recordingTitle, mute, dismiss, stopTitle, stop: String
    let ignored: [String]
    let busy: Bool
    let recordingID, source: String?
    var controls: Controls? = nil
}

final class MeetingPrompts: NSObject {
    var send: (([String: String]) -> Void)?
    var readLevel: ((String, @escaping (Double) -> Void) -> Void)?
    var usingMicrophone: (() -> Bool)?
    private var config: MeetingPromptConfig?
    var startingTitle: String? { config?.starting }
    var showsEmma: Bool { config?.controls?.emma == true }
    private var intervals = MeetingMicIntervals()
    private var timer: Timer?
    private var panel: MeetingPanel?
    private var card: MeetingPromptCard? { panel?.contentView as? MeetingPromptCard }
    private var expiry: Timer?
    private var offeredApp: String?
    private var recordingExpanded = false
    private var quietSince: TimeInterval?
    private var sourceEnded = false

    func configure(_ next: MeetingPromptConfig?) {
        guard config != next else { return }
        if config?.target != next?.target || next == nil { intervals = MeetingMicIntervals() }
        if config?.recordingID != next?.recordingID {
            recordingExpanded = false
            quietSince = nil
            sourceEnded = false
        }
        let previousOffer = offeredApp
        config = next
        guard let next else {
            closePanel()
            timer?.invalidate()
            timer = nil
            return
        }
        if next.recordingID != nil {
            showRecording(next)
        } else if !next.busy, let app = previousOffer, !next.ignored.contains(app) {
            showOffer(next, app: app)
        } else {
            closePanel()
        }
        if timer == nil {
            let poll = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.poll() }
            poll.tolerance = 0.1
            RunLoop.main.add(poll, forMode: .common)
            timer = poll
        }
        poll()
    }

    private func poll() {
        guard let config else { return }
        let now = ProcessInfo.processInfo.systemUptime
        let active = MeetingMicrophone.activeApps()?.subtracting(config.ignored)
        if config.recordingID != nil, let app = config.source {
            intervals.observe(active, at: now)
            if let active, !active.contains(app) {
                if quietSince == nil { quietSince = now }
            } else {
                quietSince = nil
            }
            let ended = quietSince.map { now - $0 >= 4 } ?? false
            if ended != sourceEnded {
                sourceEnded = ended
                showRecording(config)
            }
            card?.setSubtitle(recordingDetail(config))
            return
        }
        let available = !config.busy && usingMicrophone?() != true
        intervals.observe(available ? active : nil, at: now)
        if let app = offeredApp, active?.contains(app) != true || !available { closePanel() }
        guard available, panel == nil, let app = intervals.next(at: now) else { return }
        showOffer(config, app: app)
    }

    private func makeCard(_ config: MeetingPromptConfig, title: String, subtitle: String, detail: String? = nil, statusColor: NSColor? = nil) -> MeetingPromptCard {
        MeetingPromptCard(title: title, subtitle: subtitle, emma: showsEmma, detail: detail,
                          statusColor: statusColor, openTitle: config.controls?.open, open: { [weak self] in
            self?.send?(["action": "open", "target": config.target])
        })
    }

    private func showOffer(_ config: MeetingPromptConfig, app: String) {
        offeredApp = app
        let title = config.controls?.detected ?? config.startTitle.replacingOccurrences(of: "{app}", with: app)
        let subtitle = [config.controls?.name, app].compactMap { $0 }.joined(separator: " · ")
        let card = makeCard(config, title: title, subtitle: subtitle, detail: config.consent)
        _ = card.addIcon("ellipsis", label: config.controls?.options ?? config.mute) { [weak self] in self?.muteMenu() }
        _ = card.addIcon("xmark", label: config.dismiss) { [weak self] in self?.closePanel() }
        card.addAction(config.controls?.start ?? config.record, primary: true) { [weak self] in
            self?.closePanel()
            self?.send?(["action": "start", "target": config.target, "app": app])
        }
        present(card, expires: 25)
    }

    private func muteMenu() {
        guard let config, let card else { return }
        let menu = NSMenu()
        let mute = menu.addItem(withTitle: config.mute, action: #selector(muteApp), keyEquivalent: "")
        mute.target = self
        menu.popUp(positioning: nil, at: NSPoint(x: card.bounds.maxX - 64, y: card.bounds.maxY - 38), in: card)
    }

    @objc private func muteApp() {
        guard let app = offeredApp else { return }
        closePanel()
        send?(["action": "mute", "app": app])
    }

    private func recordingDetail(_ config: MeetingPromptConfig) -> String {
        var parts: [String] = []
        if let controls = config.controls, let origin = controls.clockOrigin {
            let end = controls.pausedAt ?? Date().timeIntervalSince1970 * 1000
            let seconds = max(0, Int((end - origin) / 1000))
            parts.append(seconds < 3600 ? String(format: "%d:%02d", seconds / 60, seconds % 60)
                         : String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60))
        }
        if let controls = config.controls, controls.pausedAt != nil { parts.append(controls.paused) }
        if let app = config.source {
            parts.append(sourceEnded ? config.stopTitle.replacingOccurrences(of: "{app}", with: app) : app)
        }
        return parts.joined(separator: " · ")
    }

    private func showRecording(_ config: MeetingPromptConfig) {
        guard let id = config.recordingID else { return }
        offeredApp = nil
        let controls = config.controls
        let paused = controls?.pausedAt != nil
        if !recordingExpanded {
            let status = (paused ? controls?.paused : config.recordingTitle) ?? config.recordingTitle
            let help = [controls?.expand ?? "Show recording controls", status, sourceEnded ? config.stopTitle.replacingOccurrences(of: "{app}", with: config.source ?? "") : nil]
                .compactMap { $0 }.joined(separator: " · ")
            let tile = MeetingPromptCard.recordingTile(emma: showsEmma, paused: paused, label: help, readLevel: { [weak self] reply in
                guard let read = self?.readLevel else { reply(0); return }
                read(id, reply)
            }) { [weak self] in
                guard let self, let current = self.config, current.recordingID == id else { return }
                self.recordingExpanded = true
                self.showRecording(current)
            }
            present(tile)
            return
        }
        let card = makeCard(config, title: controls?.name ?? config.recordingTitle, subtitle: recordingDetail(config),
                            statusColor: paused ? .systemOrange : .systemRed)
        card.setAccessibilityHelp(paused ? controls?.paused : config.recordingTitle)
        _ = card.addIcon("arrow.down.right.and.arrow.up.left", label: controls?.collapse ?? "Collapse recording controls") { [weak self] in
            guard let self, let current = self.config, current.recordingID == id else { return }
            self.recordingExpanded = false
            self.showRecording(current)
        }
        card.addAction(controls?.stop ?? config.stop, help: config.stop) { [weak self] in
            self?.send?(["action": "stop", "id": id, "target": config.target])
        }
        if let controls {
            card.addAction(paused ? controls.resume : controls.pause, primary: paused) { [weak self] in
                self?.send?(["action": paused ? "resume" : "pause", "id": id, "target": config.target])
            }
        }
        present(card)
    }

    func notice(_ title: String, dismiss: String) {
        closePanel()
        let card = MeetingPromptCard(title: config?.controls?.name ?? "Agent OS", subtitle: nil, emma: showsEmma, detail: title)
        card.addAction(dismiss) { [weak self] in self?.closePanel() }
        present(card, expires: 25)
    }

    private func closePanel() {
        expiry?.invalidate()
        expiry = nil
        panel?.orderOut(nil)
        panel = nil
        offeredApp = nil
    }

    private func present(_ card: NSView, expires: TimeInterval? = nil) {
        expiry?.invalidate()
        let window = panel ?? MeetingPanel(size: .zero)
        let screen = panel?.screen
        window.contentView = card
        window.setContentSize(card.fittingSize)
        panel = window
        window.present(on: screen)
        if let expires {
            expiry = Timer.scheduledTimer(withTimeInterval: expires, repeats: false) { [weak self] _ in self?.closePanel() }
        }
    }
}

private final class MeetingPanel: NSPanel {
    init(size: NSSize, captureHost: Bool = false) {
        super.init(contentRect: NSRect(origin: .zero, size: size), styleMask: captureHost ? [.titled, .nonactivatingPanel] : [.borderless, .nonactivatingPanel],
                   backing: .buffered, defer: false)
        title = "Agent OS"
        if captureHost { titleVisibility = .hidden; titlebarAppearsTransparent = true }
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        level = .floating
        hidesOnDeactivate = false
        canHide = false
        becomesKeyOnlyIfNeeded = true
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
    }

    func present(on previousScreen: NSScreen? = nil) {
        let screen = previousScreen ?? NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let bounds = screen?.visibleFrame {
            setFrameTopLeftPoint(NSPoint(x: bounds.minX + 12, y: bounds.maxY - 12))
        }
        invalidateShadow()
        orderFrontRegardless()
    }
}

/// WebKit waits for a visible document before opening a microphone. While a
/// hidden window starts recording, host its content behind a small status
/// panel. Keep its original size and constraints. Return it as soon as the
/// microphone is open, without bringing the main window over the meeting.
final class MeetingCaptureWindow {
    private weak var original: NSWindow?
    private var page: NSView?
    private var panel: NSPanel?

    func begin(in original: NSWindow, title: String, emma: Bool = false) {
        guard panel == nil, !original.occlusionState.contains(.visible), let page = original.contentView else { return }
        let cover = MeetingPromptCard(title: title, subtitle: nil, emma: emma)
        let window = MeetingPanel(size: cover.fittingSize, captureHost: true)
        guard let holder = window.contentView else { return }
        self.original = original
        self.page = page
        panel = window
        let size = page.frame.size
        original.contentView = nil
        holder.addSubview(page)
        page.frame = NSRect(origin: .zero, size: size)

        cover.frame = holder.bounds
        holder.wantsLayer = true
        holder.layer?.cornerRadius = 16
        holder.layer?.masksToBounds = true
        holder.addSubview(cover)
        window.present()
    }

    func restore() {
        guard let page else { return }
        page.removeFromSuperview()
        original?.contentView = page
        panel?.orderOut(nil)
        panel = nil
        self.page = nil
        original = nil
    }
}
