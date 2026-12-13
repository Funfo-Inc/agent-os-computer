import Foundation

/// What the window shows while this Mac's copy starts: the steps the VM tool
/// reports as it finishes each one (vm/Sources/agentos-vm/Main.swift), in the
/// person's words, and how long the last start took.
///
/// The window opens at once and says this. Before, it opened only when
/// everything answered, about 15 seconds after a click, and in between the
/// only sign of life was "OS…" in the menu bar.
enum StartProgress {
    /// Each step: how the line the tool says when it is done begins, and what
    /// the page calls the step, in this Mac's language (MacLanguage.swift).
    static var steps: [(done: String, label: String)] {
        [
            ("The VM is up", macText(
                "Preparing your agent computer", ja: "エージェントコンピューターを準備しています", zh: "正在准备智能体电脑")),
            ("The data stack answers", macText(
                "Opening your chats and files", ja: "チャットとファイルを開いています", zh: "正在打开聊天和文件")),
            ("The web app and the agent computer answer", macText(
                "Starting your agents", ja: "エージェントを起動しています", zh: "正在启动智能体")),
        ]
    }

    /// How many steps are done, from what the tool has said since this start
    /// began. A later step counts the ones before it as done.
    static func stepsDone(_ lines: [String]) -> Int {
        var done = 0
        for (index, step) in steps.enumerated() where lines.contains(where: { $0.hasPrefix(step.done) }) {
            done = max(done, index + 1)
        }
        return done
    }

    /// What the setup window says under its bar (while Agent OS is set up,
    /// updated or restarted) after a line the VM tool said: the step under
    /// way, in this Mac's language, once the start reaches its steps. Any
    /// other line is the tool's own English, shown as it is in English and
    /// not at all in another language: then the window keeps what it said
    /// ("Installing…"). Nothing means keep it.
    static func detail(after line: String) -> String? {
        if line.hasPrefix("The VM gets ") { return steps[0].label }
        let done = stepsDone([line])
        if done > 0 { return done < steps.count ? steps[done].label : opening }
        if line.hasPrefix("Downloaded Agent OS") || line.hasPrefix("Unpacking the ") {
            return macText("Unpacking…", ja: "展開しています…", zh: "正在解压…")
        }
        return MacLanguage.current == .en ? line : nil
    }

    /// How long a start usually takes, from the last ordinary one: rounded up
    /// to 5 seconds, or to minutes past one. Nothing when there was none yet,
    /// or when the number makes no sense.
    static func estimate(lastSeconds: Double?) -> String? {
        guard let lastSeconds, lastSeconds.isFinite, lastSeconds > 0, lastSeconds < 30 * 60 else { return nil }
        let seconds = max(5, Int((lastSeconds / 5).rounded(.up)) * 5)
        if seconds < 60 {
            return macText(
                "Usually ready in about \(seconds) seconds.",
                ja: "いつもは \(seconds) 秒ほどで準備できます。", zh: "通常约 \(seconds) 秒即可就绪。")
        }
        let minutes = Int((Double(seconds) / 60).rounded(.up))
        return minutes == 1
            ? macText("Usually ready in about a minute.", ja: "いつもは 1 分ほどで準備できます。", zh: "通常约一分钟即可就绪。")
            : macText(
                "Usually ready in about \(minutes) minutes.",
                ja: "いつもは \(minutes) 分ほどで準備できます。", zh: "通常约 \(minutes) 分钟即可就绪。")
    }

    /// The page while it starts. `window.agentOSStartStep(n)` moves it on
    /// without loading it again, and answers true, so the app can tell a page
    /// that is not there yet (it then loads the page afresh). `mark`: the
    /// Agent OS mark (src/app/icon.svg, which build.sh puts in the app), shown
    /// above the steps; without it the page has none.
    static func page(stepsDone: Int, estimate: String?, mark: Data? = nil) -> String {
        let items = steps.enumerated().map { index, step in
            "<li class=\"\(index < stepsDone ? "done" : index == stepsDone ? "now" : "")\">\(escape(step.label))</li>"
        }.joined()
        let note = estimate.map { "<p class=\"note\">\(escape($0))</p>" } ?? ""
        return """
            \(head)
            <main>
            \(image(mark))
            <h1 id="title">\(stepsDone >= steps.count ? opening : starting)</h1>
            <ol>\(items)</ol>
            \(note)
            </main>
            <script>
            window.agentOSStartStep = function (n) {
              document.querySelectorAll("li").forEach(function (li, i) {
                li.className = i < n ? "done" : i === n ? "now" : "";
              });
              document.getElementById("title").textContent = n >= \(steps.count) ? "\(opening)" : "\(starting)";
              return true;
            };
            </script>
            """
    }

    /// A page with one line while the computer stops.
    static func message(_ text: String, mark: Data? = nil) -> String {
        "\(head)<main class=\"centred\">\(image(mark))<p class=\"message\">\(escape(text))</p></main>"
    }

    /// Only the window that displayed these controls handles the retry.
    static let retryURL = URL(string: "agent-os-recovery://retry")!

    static func recovery(error: String?, cloud: URL, mark: Data? = nil) -> String {
        let more = macText("Show details", ja: "詳細を表示", zh: "显示详细信息")
        let detail = error.map { "<details><summary>\(more)</summary><pre>\(escape($0))</pre></details>" } ?? ""
        let heading = error == nil
            ? macText("Agent OS has stopped on this Mac", ja: "この Mac の Agent OS が停止しました", zh: "此 Mac 上的 Agent OS 已停止")
            : macText("Agent OS could not start on this Mac", ja: "この Mac で Agent OS を起動できませんでした", zh: "Agent OS 无法在此 Mac 上启动")
        return """
            \(head)<main class="centred recovery">
            \(image(mark))
            <h1>\(heading)</h1>
            <div class="actions">
            <form method="post" action="\(retryURL.absoluteString)"><button>\(macText("Start Again", ja: "もう一度起動", zh: "重新启动"))</button></form>
            <a href="\(escape(cloud.absoluteString))">\(macText("Open Agent OS Cloud", ja: "Agent OS Cloud を開く", zh: "打开 Agent OS Cloud"))</a>
            </div>
            \(detail)
            </main>
            """
    }

    /// The mark as a picture of its own: inlined, since the page has no
    /// address to load a file from, and kept apart from the page's markup.
    private static func image(_ mark: Data?) -> String {
        guard let mark, !mark.isEmpty else { return "" }
        return "<img class=\"mark\" alt=\"\" src=\"data:image/svg+xml;base64,\(mark.base64EncodedString())\">"
    }

    static var starting: String { macText("Starting Agent OS", ja: "Agent OS を起動しています", zh: "正在启动 Agent OS") }
    static var opening: String { macText("Opening Agent OS", ja: "Agent OS を開いています", zh: "正在打开 Agent OS") }

    /// The look both share: the Mac's own colours in light and dark, the
    /// Agent OS mark above the heading, a mark before each step (a tick when
    /// done, a turning ring on the one under way, an empty ring after it),
    /// and no motion for a person who asked macOS for less. In this Mac's
    /// language, so WebKit picks the right forms of shared CJK characters.
    private static var head: String { """
        <!doctype html><html lang="\(MacLanguage.current.tag)"><meta charset="utf-8"><meta name="color-scheme" content="light dark">
        <style>
        body { margin: 0; min-height: 100vh; display: grid; place-items: center;
          background: Canvas; color: CanvasText; font: 14px -apple-system, system-ui, sans-serif;
          padding: 0 24px; -webkit-user-select: none; cursor: default; }
        main { width: 250px; max-width: 100%; padding: 24px 0; }
        .mark { display: block; width: 48px; height: 48px; margin: 0 0 18px;
          -webkit-user-drag: none; }
        main.centred { width: 360px; text-align: center; }
        .centred .mark { margin: 0 auto 18px; }
        h1 { font-size: 18px; font-weight: 600; margin: 0 0 16px; }
        ol { list-style: none; margin: 0; padding: 0; }
        li { display: flex; align-items: center; gap: 10px; margin: 0 0 9px;
          color: color-mix(in srgb, CanvasText 58%, Canvas); }
        li::before { content: ""; box-sizing: border-box; width: 14px; height: 14px; flex: none;
          border: 1.5px solid currentColor; border-radius: 50%; opacity: .5; }
        li.now { color: CanvasText; font-weight: 600; }
        li.now::before { opacity: 1; border-color: GrayText; border-top-color: CanvasText;
          animation: turn .8s linear infinite; }
        li.done, .note { color: color-mix(in srgb, CanvasText 73%, Canvas); }
        li.done::before { content: "✓"; border: 0; opacity: 1; font-size: 13px;
          line-height: 14px; text-align: center; }
        .note { margin: 18px 0 0; font-size: 13px; }
        .message { margin: 0; }
        .actions { display: flex; align-items: center; justify-content: center; gap: 16px; flex-wrap: wrap; }
        .actions form { margin: 0; }
        .actions button { font: inherit; padding: 6px 14px; }
        .actions a { color: light-dark(#1654a0, #99c4ff); text-underline-offset: 3px; }
        details { margin-top: 18px; font-size: 13px; }
        summary { color: color-mix(in srgb, CanvasText 73%, Canvas); }
        pre { text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 12em;
          overflow: auto; -webkit-user-select: text; }
        @keyframes turn { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { li.now::before { animation: none; } }
        </style>
        """ }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }
}
