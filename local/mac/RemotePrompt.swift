import Cocoa

/// The questions using this Mac from other devices asks on the Mac itself
/// (local/mac/vm/Sources/agentos-vm/RemoteAccess.swift): may a browser on
/// another device use it, and may it be turned on at all. Only the person at
/// the Mac can answer them, here: the web app that asks is reachable from
/// inside the VM, so an answer given there would prove nothing.
///
/// The VM tool says `REMOTE {"ask":{...}}` and this shows a small window; the
/// answer goes back on the tool's input as `REMOTE {"answer":{"id":…,"allow":…}}`.
/// `REMOTE {"settled":"<id>"}` takes a question down that is no longer asked
/// (it waited too long).
final class RemotePrompts {
    /// Writes one line to the VM tool's input.
    var answer: ((String) -> Void)?
    private var shown: [String: NSPanel] = [:]

    func heard(_ line: String) {
        guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { return }
        if let id = object["settled"] as? String {
            close(id)
            return
        }
        guard let ask = object["ask"] as? [String: Any], let id = ask["id"] as? String,
              let kind = ask["kind"] as? String
        else { return }
        switch kind {
        case "pair":
            let device = (ask["device"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "A browser"
            var detail = "\(device) wants to use Agent OS on this Mac: its agents, chats, files, terminal and browser, as if you were sitting here."
            if let from = ask["from"] as? String, let place = Locale.current.localizedString(forRegionCode: from) {
                detail += " It is connecting from \(place)."
            }
            detail += "\n\nAllow it only if you are opening Agent OS on that device yourself and it shows the same code."
            show(
                id: id, title: "Allow a browser to use this Mac?", detail: detail,
                code: ask["code"] as? String, allow: "Allow", deny: "Don't Allow")
        case "turn-on":
            show(
                id: id, title: "Use this Mac from other devices?",
                detail: "Agent OS on this Mac gets an address on the internet. A browser on another device can use it only after you allow that browser here, on this Mac, each time a new one asks.\n\nYou can turn it off, or remove a browser, in Settings.",
                code: nil, allow: "Turn On", deny: "Cancel")
        default:
            return
        }
    }

    /// Every question goes when the VM tool ends: nobody is left to answer.
    func closeAll() {
        for id in Array(shown.keys) { close(id) }
    }

    private func close(_ id: String) {
        shown.removeValue(forKey: id)?.close()
    }

    private func reply(_ id: String, allow: Bool) {
        guard shown[id] != nil else { return }
        close(id)
        let line = "REMOTE " + String(decoding: (try? JSONSerialization.data(
            withJSONObject: ["answer": ["id": id, "allow": allow]], options: [.sortedKeys])) ?? Data(), as: UTF8.self)
        answer?(line)
    }

    private func show(id: String, title: String, detail: String, code: String?, allow: String, deny: String) {
        close(id)
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 200),
            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        panel.title = "Agent OS"
        panel.isReleasedWhenClosed = false
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isFloatingPanel = true

        let column = NSStackView()
        column.orientation = .vertical
        column.alignment = .leading
        column.spacing = 12
        column.edgeInsets = NSEdgeInsets(top: 20, left: 24, bottom: 20, right: 24)

        let heading = NSTextField(wrappingLabelWithString: title)
        heading.font = .boldSystemFont(ofSize: 15)
        column.addArrangedSubview(heading)
        if let code {
            let codeLabel = NSTextField(labelWithString: code)
            codeLabel.font = .monospacedDigitSystemFont(ofSize: 30, weight: .semibold)
            codeLabel.setAccessibilityLabel("Code \(code)")
            column.addArrangedSubview(codeLabel)
        }
        let body = NSTextField(wrappingLabelWithString: detail)
        body.textColor = .secondaryLabelColor
        body.preferredMaxLayoutWidth = 372
        column.addArrangedSubview(body)

        let buttons = NSStackView()
        buttons.orientation = .horizontal
        buttons.spacing = 10
        let no = PromptButton(title: deny) { [weak self] in self?.reply(id, allow: false) }
        no.keyEquivalent = "\u{1b}"
        let yes = PromptButton(title: allow) { [weak self] in self?.reply(id, allow: true) }
        // Not the default button: Return must not let a browser in.
        let spacer = NSView()
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        buttons.addArrangedSubview(spacer)
        buttons.addArrangedSubview(no)
        buttons.addArrangedSubview(yes)
        column.addArrangedSubview(buttons)
        buttons.widthAnchor.constraint(equalTo: column.widthAnchor, constant: -48).isActive = true
        for view in [heading, body] { view.widthAnchor.constraint(equalToConstant: 372).isActive = true }

        panel.contentView = column
        // Closing the window is a no.
        let closer = PanelCloser { [weak self] in self?.reply(id, allow: false) }
        panel.delegate = closer
        objc_setAssociatedObject(panel, &PanelCloser.key, closer, .OBJC_ASSOCIATION_RETAIN)
        shown[id] = panel
        panel.layoutIfNeeded()
        panel.setContentSize(column.fittingSize)
        panel.center()
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        // Said out loud too, for someone not looking at the screen.
        NSSound.beep()
    }
}

private final class PromptButton: NSButton {
    private let handler: () -> Void

    init(title: String, handler: @escaping () -> Void) {
        self.handler = handler
        super.init(frame: .zero)
        self.title = title
        bezelStyle = .rounded
        target = self
        action = #selector(press)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    @objc private func press() { handler() }
}

private final class PanelCloser: NSObject, NSWindowDelegate {
    static var key = 0
    private let closed: () -> Void
    private var done = false

    init(closed: @escaping () -> Void) {
        self.closed = closed
    }

    func windowWillClose(_ notification: Notification) {
        guard !done else { return }
        done = true
        closed()
    }
}
