import Foundation

/// Run with the Mac shell's sources: swiftc local/mac/StartProgress.swift local/mac/MacLanguage.swift
/// local/mac/tests/StartProgressTests.swift -o /tmp/check-start && /tmp/check-start
@main
enum StartProgressTests {
    static func main() {
        // The texts below are the English ones, whatever this Mac speaks.
        MacLanguage.current = .en

        // The lines the VM tool says (vm/Sources/agentos-vm/Main.swift), as the
        // app reads them: each step is done once its line came.
        precondition(StartProgress.stepsDone([]) == 0)
        precondition(StartProgress.stepsDone(["The VM gets 6 processors and 12 GB of memory (chosen)"]) == 0)
        precondition(StartProgress.stepsDone(["The VM is up at 192.168.64.2 (1.1 s)"]) == 1)
        precondition(StartProgress.stepsDone(["The VM is up at 192.168.64.2 (1.1 s)", "The data stack answers (5.9 s)"]) == 2)
        precondition(StartProgress.stepsDone([
            "The VM is up at 192.168.64.2 (1.1 s)", "The data stack answers (5.9 s)",
            "The web app and the agent computer answer (13.1 s)", "Agent OS is running: http://127.0.0.1:3110",
        ]) == 3)
        // A later step means the ones before it are done.
        precondition(StartProgress.stepsDone(["The data stack answers (5.9 s)"]) == 2)

        // The same words as the tool: a step whose line it no longer says
        // would never be ticked.
        let tool = try! String(contentsOfFile: "local/mac/vm/Sources/agentos-vm/Main.swift", encoding: .utf8)
        for step in StartProgress.steps {
            precondition(tool.contains("say(\"\(step.done)"), "Main.swift no longer says \"\(step.done)\"")
        }

        // How long it usually takes: rounded up to 5 seconds, then minutes.
        precondition(StartProgress.estimate(lastSeconds: nil) == nil)
        precondition(StartProgress.estimate(lastSeconds: 0) == nil)
        precondition(StartProgress.estimate(lastSeconds: -3) == nil)
        precondition(StartProgress.estimate(lastSeconds: .nan) == nil)
        precondition(StartProgress.estimate(lastSeconds: 3600) == nil)
        precondition(StartProgress.estimate(lastSeconds: 2) == "Usually ready in about 5 seconds.")
        precondition(StartProgress.estimate(lastSeconds: 13.4) == "Usually ready in about 15 seconds.")
        precondition(StartProgress.estimate(lastSeconds: 15) == "Usually ready in about 15 seconds.")
        precondition(StartProgress.estimate(lastSeconds: 58) == "Usually ready in about a minute.")
        precondition(StartProgress.estimate(lastSeconds: 95) == "Usually ready in about 2 minutes.")

        // The page marks the steps done, the one under way, and the rest.
        let page = StartProgress.page(stepsDone: 1, estimate: "Usually ready in about 15 seconds.")
        precondition(page.contains("<li class=\"done\">Preparing your agent computer</li>"))
        precondition(page.contains("<li class=\"now\">Opening your chats and files</li>"))
        precondition(page.contains("<li class=\"\">Starting your agents</li>"))
        precondition(page.contains("<h1 id=\"title\">Starting Agent OS</h1>"))
        precondition(page.contains("<p class=\"note\">Usually ready in about 15 seconds.</p>"))
        precondition(page.contains("window.agentOSStartStep = function"))
        precondition(page.contains("return true;"))
        // All done: the app is opening the page itself.
        precondition(StartProgress.page(stepsDone: 3, estimate: nil).contains("<h1 id=\"title\">Opening Agent OS</h1>"))
        precondition(!StartProgress.page(stepsDone: 0, estimate: nil).contains("class=\"note\""))

        // The Agent OS mark, when the app has it: the web app's own file, put
        // in the app by the build, shown as a picture above the steps.
        let mark = try! Data(contentsOf: URL(fileURLWithPath: "src/app/icon.svg"))
        let marked = StartProgress.page(stepsDone: 0, estimate: nil, mark: mark)
        precondition(marked.contains("<img class=\"mark\" alt=\"\" src=\"data:image/svg+xml;base64,\(mark.base64EncodedString())\">"))
        precondition(marked.range(of: "class=\"mark\"")!.lowerBound < marked.range(of: "<h1")!.lowerBound)
        precondition(StartProgress.message("Stopping…", mark: mark).contains("<img class=\"mark\""))
        precondition(!StartProgress.page(stepsDone: 0, estimate: nil).contains("<img"))
        precondition(!StartProgress.page(stepsDone: 0, estimate: nil, mark: Data()).contains("<img"))
        let build = try! String(contentsOfFile: "local/mac/build.sh", encoding: .utf8)
        precondition(build.contains("cp \"$HERE/../../src/app/icon.svg\" \"$APP/Contents/Resources/AgentOSMark.svg\""),
                     "build.sh no longer puts the mark in the app")
        let app = try! String(contentsOfFile: "local/mac/AgentOS.swift", encoding: .utf8)
        precondition(app.contains("forResource: \"AgentOSMark\", withExtension: \"svg\""),
                     "AgentOS.swift no longer reads the mark build.sh puts in the app")

        // A message page shows the text as text.
        precondition(StartProgress.message("Ports <3110> & more").contains("Ports &lt;3110&gt; &amp; more"))
        let cloud = URL(string: "https://example.com/app")!
        let failure = StartProgress.recovery(error: "Port <3110> is busy", cloud: cloud, mark: mark)
        precondition(failure.contains("method=\"post\" action=\"\(StartProgress.retryURL.absoluteString)\""))
        precondition(failure.contains("href=\"https://example.com/app\""))
        precondition(failure.contains("Port &lt;3110&gt; is busy"))
        precondition(!StartProgress.recovery(error: nil, cloud: cloud).contains("<details>"))

        // Under the setup window's bar: the step under way, and the tool's
        // other lines only in English.
        precondition(StartProgress.detail(after: "The VM gets 6 processors and 12 GB of memory (chosen)") == "Preparing your agent computer")
        precondition(StartProgress.detail(after: "The VM is up at 192.168.64.2 (0.6 s)") == "Opening your chats and files")
        precondition(StartProgress.detail(after: "The data stack answers (5.7 s)") == "Starting your agents")
        precondition(StartProgress.detail(after: "The web app and the agent computer answer (12.9 s)") == "Opening Agent OS")
        precondition(StartProgress.detail(after: "Downloaded Agent OS 0.383.0") == "Unpacking…")
        precondition(StartProgress.detail(after: "Unpacking the web image") == "Unpacking…")
        precondition(StartProgress.detail(after: "Making the db disk") == "Making the db disk")
        precondition(StartProgress.page(stepsDone: 0, estimate: nil).hasPrefix("<!doctype html><html lang=\"en\">"))

        // The Mac's language: the first of its languages Agent OS speaks,
        // matched as macOS matches them, else English.
        precondition(MacLanguage.pick(["ja-JP", "en-JP", "zh-Hans-JP"]) == .ja)
        precondition(MacLanguage.pick(["en-US", "ja-JP"]) == .en)
        precondition(MacLanguage.pick(["fr-FR", "ja-JP"]) == .ja)
        precondition(MacLanguage.pick(["zh-Hans-CN"]) == .zh)
        precondition(MacLanguage.pick(["zh-CN"]) == .zh)
        precondition(MacLanguage.pick(["zh-Hant-TW"]) == .en)
        precondition(MacLanguage.pick(["zh-Hant-TW", "ja-JP"]) == .ja)
        precondition(MacLanguage.pick(["fr-FR"]) == .en)
        precondition(MacLanguage.pick([]) == .en)

        // In Japanese: the page, its heading, its steps, the estimate, the
        // page shown when a start fails, and the setup window's bar.
        MacLanguage.current = .ja
        let ja = StartProgress.page(stepsDone: 1, estimate: StartProgress.estimate(lastSeconds: 13.4))
        precondition(ja.hasPrefix("<!doctype html><html lang=\"ja\">"))
        precondition(ja.contains("<li class=\"done\">エージェントコンピューターを準備しています</li>"))
        precondition(ja.contains("<li class=\"now\">チャットとファイルを開いています</li>"))
        precondition(ja.contains("<h1 id=\"title\">Agent OS を起動しています</h1>"))
        precondition(ja.contains("? \"Agent OS を開いています\" : \"Agent OS を起動しています\""))
        precondition(ja.contains("<p class=\"note\">いつもは 15 秒ほどで準備できます。</p>"))
        precondition(StartProgress.estimate(lastSeconds: 58) == "いつもは 1 分ほどで準備できます。")
        precondition(StartProgress.estimate(lastSeconds: 95) == "いつもは 2 分ほどで準備できます。")
        let jaFailure = StartProgress.recovery(error: "Port 3110 is busy", cloud: cloud)
        precondition(jaFailure.contains("<h1>この Mac で Agent OS を起動できませんでした</h1>"))
        precondition(jaFailure.contains("<button>もう一度起動</button>"))
        precondition(jaFailure.contains(">Agent OS Cloud を開く</a>"))
        precondition(jaFailure.contains("<summary>詳細を表示</summary>"))
        precondition(StartProgress.recovery(error: nil, cloud: cloud).contains("<h1>この Mac の Agent OS が停止しました</h1>"))
        precondition(StartProgress.detail(after: "The VM is up at 192.168.64.2 (0.6 s)") == "チャットとファイルを開いています")
        precondition(StartProgress.detail(after: "Unpacking the web image") == "展開しています…")
        precondition(StartProgress.detail(after: "REMOTE: this Mac can be used from other devices at https://mac-x.agent-os.computer") == nil)
        precondition(StartProgress.detail(after: "Making the db disk") == nil)
        // The step lines still tick the steps: only their labels changed.
        precondition(StartProgress.stepsDone(["The data stack answers (5.9 s)"]) == 2)

        // In Chinese, the same, and its own lang for the shared characters.
        MacLanguage.current = .zh
        let zh = StartProgress.page(stepsDone: 3, estimate: StartProgress.estimate(lastSeconds: 2))
        precondition(zh.hasPrefix("<!doctype html><html lang=\"zh-CN\">"))
        precondition(zh.contains("<li class=\"done\">正在准备智能体电脑</li>"))
        precondition(zh.contains("<h1 id=\"title\">正在打开 Agent OS</h1>"))
        precondition(zh.contains("<p class=\"note\">通常约 5 秒即可就绪。</p>"))
        precondition(StartProgress.recovery(error: "x", cloud: cloud).contains("<button>重新启动</button>"))
        precondition(StartProgress.detail(after: "The data stack answers (5.7 s)") == "正在启动智能体")

        // Every text of the app's own window gives all three languages: a
        // call with English alone does not compile (MacLanguage.swift), and
        // the window's texts all go through it.
        for text in [
            "Updating Agent OS", "Installing…", "Going back to the version you had…", "Restarting Agent OS",
            "Starting again…", "Setting up Agent OS", "Getting ready…", "Stopping Agent OS on this Mac…",
        ] {
            precondition(app.contains("macText(\"\(text)\""), "AgentOS.swift shows \"\(text)\" without its translations")
        }
        precondition(!app.contains("showSetup(detail: line"), "the setup window shows the tool's English lines again")
        precondition(build.contains("\"$HERE/MacLanguage.swift\""), "build.sh no longer builds MacLanguage.swift")

        print("StartProgressTests: all passed")
    }
}
