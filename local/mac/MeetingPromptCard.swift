import AppKit

/// A compact, nonactivating meeting card. Its background opens the agent's chat;
/// each control takes its own first click, even above a full-screen meeting.
final class MeetingPromptCard: NSView {
    private let openButton: MeetingCardButton?
    private let statusColor: NSColor?
    private let subtitle = NSTextField(labelWithString: "")
    private let titleField = NSTextField(labelWithString: "")
    private let column = NSStackView()
    private let header = NSStackView()
    private let buttons = NSStackView()

    init(title: String, subtitle: String?, emma: Bool, detail: String? = nil,
         statusColor: NSColor? = nil, openTitle: String? = nil, open: (() -> Void)? = nil) {
        self.statusColor = statusColor
        if let open, let openTitle {
            openButton = MeetingCardButton(title: openTitle, action: open)
        } else {
            openButton = nil
        }
        super.init(frame: .zero)
        appearance = NSAppearance(named: .darkAqua)
        wantsLayer = true
        layer?.cornerRadius = 16
        layer?.cornerCurve = .continuous
        layer?.backgroundColor = NSColor(srgbRed: 0.19, green: 0.20, blue: 0.24, alpha: 1).cgColor
        layer?.borderColor = NSColor(white: 1, alpha: 0.12).cgColor
        layer?.borderWidth = 0.7

        if let openButton {
            // Keep a real button for VoiceOver and keyboard activation. The
            // visible heading and avatar above it are its label and artwork.
            addSubview(openButton)
            openButton.translatesAutoresizingMaskIntoConstraints = false
            openButton.title = ""
            openButton.setAccessibilityLabel(openTitle)
            openButton.toolTip = openTitle
            NSLayoutConstraint.activate([
                openButton.leadingAnchor.constraint(equalTo: leadingAnchor),
                openButton.trailingAnchor.constraint(equalTo: trailingAnchor),
                openButton.topAnchor.constraint(equalTo: topAnchor),
                openButton.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
        }
        column.orientation = .vertical
        column.alignment = .leading
        column.spacing = 10
        addSubview(column)
        column.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 340),
            column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            column.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            column.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
        ])

        header.orientation = .horizontal
        header.distribution = .fill
        header.alignment = .centerY
        header.spacing = 9
        column.addArrangedSubview(header)
        header.widthAnchor.constraint(equalTo: column.widthAnchor).isActive = true
        header.addArrangedSubview(Self.avatar(emma: emma, side: 42))
        let labels = NSStackView()
        labels.orientation = .vertical
        labels.alignment = .leading
        labels.spacing = 3
        header.addArrangedSubview(labels)
        labels.setContentHuggingPriority(.defaultLow, for: .horizontal)
        titleField.stringValue = title
        titleField.font = .systemFont(ofSize: 14, weight: .semibold)
        titleField.textColor = .white
        labels.addArrangedSubview(titleField)
        self.subtitle.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        self.subtitle.textColor = NSColor(white: 0.79, alpha: 1)
        if let subtitle {
            setSubtitle(subtitle)
            labels.addArrangedSubview(self.subtitle)
        }
        for field in labels.arrangedSubviews.compactMap({ $0 as? NSTextField }) {
            field.lineBreakMode = .byTruncatingTail
            field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            field.widthAnchor.constraint(lessThanOrEqualTo: labels.widthAnchor).isActive = true
        }
        if let detail {
            let text = NSTextField(wrappingLabelWithString: detail)
            text.font = .systemFont(ofSize: 12)
            text.textColor = NSColor(white: 0.87, alpha: 1)
            column.addArrangedSubview(text)
            text.widthAnchor.constraint(equalTo: column.widthAnchor).isActive = true
        }
        buttons.orientation = .horizontal
        buttons.spacing = 7
        buttons.addArrangedSubview(NSView())
        buttons.isHidden = true
        column.addArrangedSubview(buttons)
        buttons.widthAnchor.constraint(equalTo: column.widthAnchor).isActive = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    private static func avatar(emma: Bool, side: CGFloat) -> NSView {
        let tile = NSView()
        tile.wantsLayer = true
        tile.layer?.cornerRadius = 10
        tile.layer?.cornerCurve = .continuous
        tile.layer?.backgroundColor = NSColor(srgbRed: 0.94, green: 0.89, blue: 0.96, alpha: 1).cgColor
        let image = NSImageView()
        if emma, let url = Bundle.main.url(forResource: "MeetingEmma", withExtension: "png") {
            image.image = NSImage(contentsOf: url)
        }
        if image.image == nil {
            image.image = NSImage(systemSymbolName: "waveform", accessibilityDescription: nil)
            image.contentTintColor = NSColor(srgbRed: 0.53, green: 0.25, blue: 0.66, alpha: 1)
        }
        image.imageScaling = .scaleProportionallyUpOrDown
        image.translatesAutoresizingMaskIntoConstraints = false
        tile.addSubview(image)
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: side), tile.heightAnchor.constraint(equalToConstant: side),
            image.centerXAnchor.constraint(equalTo: tile.centerXAnchor), image.centerYAnchor.constraint(equalTo: tile.centerYAnchor),
            image.widthAnchor.constraint(equalToConstant: side - 8), image.heightAnchor.constraint(equalToConstant: side - 8),
        ])
        tile.setAccessibilityElement(false)
        return tile
    }

    static func recordingTile(emma: Bool, paused: Bool, label: String,
                              readLevel: @escaping (@escaping (Double) -> Void) -> Void,
                              action: @escaping () -> Void) -> NSButton {
        let button = MeetingCardButton(title: "", action: action)
        button.setAccessibilityLabel(label)
        button.toolTip = label
        let side: CGFloat = 48
        let avatar = avatar(emma: emma, side: side)
        avatar.translatesAutoresizingMaskIntoConstraints = false
        button.addSubview(avatar)
        let indicator: NSView
        if paused {
            indicator = NSView()
            indicator.wantsLayer = true
            indicator.layer?.cornerRadius = 6
            indicator.layer?.backgroundColor = NSColor.systemOrange.cgColor
            indicator.layer?.borderWidth = 1.5
            indicator.layer?.borderColor = NSColor.white.cgColor
            let bars = NSImageView(image: NSImage(systemSymbolName: "pause.fill", accessibilityDescription: nil)!)
            bars.frame = NSRect(x: 3, y: 3, width: 6, height: 6)
            bars.contentTintColor = .black
            indicator.addSubview(bars)
        } else {
            indicator = MeetingWaveformBadge(readLevel: readLevel)
        }
        indicator.translatesAutoresizingMaskIntoConstraints = false
        indicator.setAccessibilityElement(false)
        button.addSubview(indicator)
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(equalToConstant: side), button.heightAnchor.constraint(equalToConstant: side),
            avatar.centerXAnchor.constraint(equalTo: button.centerXAnchor), avatar.centerYAnchor.constraint(equalTo: button.centerYAnchor),
            indicator.widthAnchor.constraint(equalToConstant: paused ? 12 : 24),
            indicator.heightAnchor.constraint(equalToConstant: paused ? 12 : 14),
            indicator.trailingAnchor.constraint(equalTo: button.trailingAnchor, constant: -2),
            indicator.bottomAnchor.constraint(equalTo: button.bottomAnchor, constant: -2),
        ])
        return button
    }

    func setSubtitle(_ text: String) {
        guard let statusColor else {
            if subtitle.stringValue != text { subtitle.stringValue = text }
            return
        }
        let line = "●  " + text
        guard subtitle.stringValue != line else { return }
        let value = NSMutableAttributedString(string: line, attributes: [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular),
            .foregroundColor: NSColor(white: 0.79, alpha: 1),
        ])
        value.addAttribute(.foregroundColor, value: statusColor, range: NSRange(location: 0, length: 1))
        subtitle.attributedStringValue = value
        subtitle.setAccessibilityLabel(text)
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let hit = super.hitTest(point) else { return nil }
        var view: NSView? = hit
        while let current = view, current !== self {
            if let button = current as? NSButton { return button }
            view = current.superview
        }
        return openButton ?? hit
    }

    func addAction(_ title: String, primary: Bool = false, help: String? = nil, action: @escaping () -> Void) {
        let button = MeetingCardButton(title: title, action: action)
        let text = NSAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 12, weight: .medium),
            .foregroundColor: primary ? NSColor(srgbRed: 0.15, green: 0.08, blue: 0.22, alpha: 1) : NSColor.white,
        ])
        button.attributedTitle = text
        button.wantsLayer = true
        button.layer?.cornerRadius = 7
        button.layer?.backgroundColor = (primary
            ? NSColor(srgbRed: 0.83, green: 0.71, blue: 0.96, alpha: 1)
            : NSColor(white: 1, alpha: 0.12)).cgColor
        button.toolTip = help
        buttons.addArrangedSubview(button)
        button.widthAnchor.constraint(equalToConstant: ceil(text.size().width) + 22).isActive = true
        button.heightAnchor.constraint(equalToConstant: 27).isActive = true
        buttons.isHidden = false
    }

    func addIcon(_ symbol: String, label: String, action: @escaping () -> Void) -> NSButton {
        let button = MeetingCardButton(title: label, action: action)
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
        button.imagePosition = .imageOnly
        button.contentTintColor = NSColor(white: 0.73, alpha: 1)
        button.setAccessibilityLabel(label)
        button.toolTip = label
        header.addArrangedSubview(button)
        button.widthAnchor.constraint(equalToConstant: 21).isActive = true
        button.heightAnchor.constraint(equalToConstant: 24).isActive = true
        return button
    }
}

/// A short history of the louder track. The native clock keeps ticking while the recording page is hidden.
private final class MeetingWaveformBadge: NSView {
    private let readLevel: (@escaping (Double) -> Void) -> Void
    private var levels = Array(repeating: CGFloat.zero, count: 7)
    private var timer: Timer?
    private var reading = false

    init(readLevel: @escaping (@escaping (Double) -> Void) -> Void) {
        self.readLevel = readLevel
        super.init(frame: .zero)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        timer?.invalidate()
        timer = nil
        guard window != nil else { return }
        let tick = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.sample() }
        RunLoop.main.add(tick, forMode: .common)
        timer = tick
    }

    private func sample() {
        guard !reading else { return }
        reading = true
        readLevel { [weak self] level in
            guard let self else { return }
            reading = false
            levels.removeFirst()
            levels.append(level.isFinite ? CGFloat(sqrt(min(1, max(0, level)))) : 0)
            needsDisplay = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let capsule = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 6.5, yRadius: 6.5)
        NSColor(srgbRed: 0.27, green: 0.12, blue: 0.41, alpha: 1).setFill()
        capsule.fill()
        NSColor(white: 1, alpha: 0.92).setStroke()
        capsule.lineWidth = 1
        capsule.stroke()

        let wave = NSBezierPath()
        wave.lineCapStyle = .round
        wave.lineWidth = 1.75
        for (index, level) in levels.enumerated() {
            let x = bounds.midX + CGFloat(index - levels.count / 2) * 2.6
            let height = 0.25 + level * 3.75
            wave.move(to: NSPoint(x: x, y: bounds.midY - height))
            wave.line(to: NSPoint(x: x, y: bounds.midY + height))
        }
        NSColor.white.setStroke()
        wave.stroke()
    }
}

private final class MeetingCardButton: NSButton {
    private let handler: () -> Void
    init(title: String, action: @escaping () -> Void) {
        handler = action
        super.init(frame: .zero)
        self.title = title
        isBordered = false
        target = self
        self.action = #selector(press)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }
    override func highlight(_ flag: Bool) {
        super.highlight(flag)
        alphaValue = flag ? 0.72 : 1
    }
    @objc private func press() { handler() }
}
