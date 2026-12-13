"use client";

import { HttpAgent } from "@ag-ui/client";
import { CopilotChatMessageView, CopilotKitProvider, type Message } from "@copilotkit/react-core/v2";
import { Play, RotateCcw } from "lucide-react";
import * as React from "react";

import { processFollowUpPrompt } from "@/lib/chat/process-follow-up-prompt";
import { CLAUDE_REPORT, REPLAY_ACTIVITY, REPLAY_PATH, REPLAY_SESSION, replayCodingActivity, replayCounts, type ReplayCli } from "./coding-replay";
import { PREVIEW_CODING_INFO, WaitingSidebarsPreview, withPreviewFolder } from "./waiting-sidebars";
import { AgentOsCopilotAssistantMessage } from "@/components/chat/agent-os-copilot-assistant-message";
import { AgentOsCopilotUserMessage, AskedQuestionsContext } from "@/components/chat/agent-os-copilot-user-message";
import { AskUserTailQuestionContext } from "@/components/chat/ask-user-card";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { questionFromToolArgs } from "@/components/chat/ask-user-questions";
import { AGENT_OS_STOPPED_RUN_MARKER, latestActivityToolCallId } from "@/components/chat/message-transforms";
import { ThreadScrollView, renderStableThreadMessages } from "@/components/chat/thread-scroll-view";
import { revealMessage } from "@/components/chat/thread-search-dom";
import { AgentOsCopilotToolRenderers, CopilotRunStateContext } from "@/components/chat/tool-cards";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { answerTopicKey, type AgentQuestionAnswer, type AgentQuestionPayload } from "@/lib/agent-questions/validation";

const agents = { default: new HttpAgent({ url: "/unused-preview-agent" }) };
const QUESTION_ID = "preview-chat-activity-question";
type QuestionFixture = { status: "pending" | "answered"; answer: AgentQuestionAnswer | null };
const copy = {
  en: {
    codingResult: "Claude Code finished. All tests passed.",
    codingRequest: "Run the tests in Claude Code.",
    codingReply: "Claude Code is running the tests. I’ll report back when they finish.",
    request: "Find the stores listed in SFA for each year.",
    intro: "I’ll verify the connected bot and check which tables are available.",
    progress: "The connected bot matches SFA and is verified. I’m checking the actual store-name fields in each year’s table, then searching without retrieving sensitive fields.",
    answer: "I found the store records for each year.\n\n| Year | Stores |\n| --- | ---: |\n| 2024 | 128 |\n| 2025 | 156 |\n| 2026 | 184 |\n\nThe search used only store names and record IDs. No sensitive fields were retrieved.",
    questionContext: "I found records for three years. Choose which years to include; this only changes the report, not the source records.",
    question: "Which years should I include in the report? Each year is one table in **SFA**, searched by `store_name` only.",
    options: ["All years", "2026 only"],
    questionClosing: "I’ll wait for your selection before preparing the report.",
    confirmation: "Ready to prepare the report? It goes to [Reports](https://example.com/reports) as a **draft**:\n\n- 2024–2026 store counts\n- Store names and record IDs only",
    confirm: "Prepare report",
    reply: "Thanks — I’ll use your selection for the report.",
  },
  ja: {
    codingResult: "Claude Code の実行が完了し、すべてのテストが通りました。",
    codingRequest: "Claude Code でテストを実行してください。",
    codingReply: "Claude Code でテストを実行中です。結果が出たらお知らせします。",
    request: "SFA の各年度の店舗名を調べてください。",
    intro: "接続中のBotと、利用できるテーブルを確認します。",
    progress: "接続Botは指定の「SFA」と一致し、検証済みです。各年度の表の実際の店舗名項目を確認し、機密項目を取得せずに検索します。",
    answer: "各年度の店舗レコードを確認しました。\n\n| 年度 | 店舗数 |\n| --- | ---: |\n| 2024 | 128 |\n| 2025 | 156 |\n| 2026 | 184 |\n\n店舗名とレコードIDのみを使用しました。機密項目は取得していません。",
    questionContext: "3年分のレコードが見つかりました。レポートに含める年度を選んでください。元のレコードは変更されません。",
    question: "レポートにはどの年度を含めますか？各年度は **SFA** の1テーブルで、`store_name` だけで検索します。",
    options: ["すべての年度", "2026年度のみ"],
    questionClosing: "選択をいただいてからレポートを作成します。",
    confirmation: "レポートを作成してよろしいですか？[レポート](https://example.com/reports)に**下書き**として保存します。\n\n- 2024〜2026年度の店舗数\n- 店舗名とレコードIDのみ",
    confirm: "レポートを作成",
    reply: "ありがとうございます。選択された年度でレポートを作成します。",
  },
  "zh-CN": {
    codingResult: "Claude Code 已运行完毕，所有测试均已通过。",
    codingRequest: "请用 Claude Code 运行测试。",
    codingReply: "Claude Code 正在运行测试。完成后我会告诉你结果。",
    request: "请查找 SFA 各年度的门店名称。",
    intro: "我会先验证已连接的机器人，并检查可用的数据表。",
    progress: "已确认连接的机器人与指定的 SFA 一致。我正在检查各年度表中的实际门店名称字段，随后进行搜索，不读取敏感字段。",
    answer: "已找到各年度的门店记录。\n\n| 年度 | 门店数 |\n| --- | ---: |\n| 2024 | 128 |\n| 2025 | 156 |\n| 2026 | 184 |\n\n搜索仅使用了门店名称和记录 ID，未读取敏感字段。",
    questionContext: "已找到三个年度的记录。请选择报告中要包含的年度；原始记录不会被修改。",
    question: "报告中应包含哪些年度？每个年度对应 **SFA** 中的一张表，只按 `store_name` 搜索。",
    options: ["所有年度", "仅 2026 年度"],
    questionClosing: "我会等待您的选择，然后准备报告。",
    confirmation: "可以开始准备报告了吗？报告将以**草稿**形式保存到[报告](https://example.com/reports)：\n\n- 2024–2026 年度的店铺数\n- 仅店铺名称和记录 ID",
    confirm: "准备报告",
    reply: "谢谢，我会按您选择的年度准备报告。",
  },
};

// The real transcript stamps replies from memory (or the live stream); the
// reply footer shows it on hover.
const ANSWERED_AT = "2026-10-27T11:19:00Z";

function call(id: string, command: string): Message {
  return { id, role: "assistant", content: "", toolCalls: [{ id, type: "function", function: { name: "execute_command", arguments: JSON.stringify({ command }) } }] };
}
function result(id: string, output: unknown): Message {
  return { id: `${id}:result`, role: "tool", toolCallId: id, content: JSON.stringify(output) };
}

const LIVE = {
  claude: {
    tool: "Claude Code", agent: "Claude Code Cody",
    ask: "Two spaces in a title become two dashes in its slug. Can you fix that?",
    command: "claude -p --dangerously-skip-permissions --output-format stream-json --verbose --include-partial-messages < ../task.txt",
    started: "Claude Code is on it. I’ll check its work and report back when it finishes.",
    report: "Fixed. Runs of spaces now become one dash: I ran the tests myself and all 14 pass. The change is in `src/lib/slug.ts`, with a new test beside it.",
  },
  codex: {
    tool: "Codex", agent: "Codex Ada",
    ask: "Can you build an interactive site to show all the sharing features?",
    command: "codex exec -m gpt-6.2-sol -c model_reasoning_effort=\"xhigh\" --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check --json 'Create ChatGPT-sharing-guide.html …'",
    started: "The site is being built now. I’ll check its content and its controls and report back when it finishes.",
    report: "The guide is ready: `sharing-guide/ChatGPT-sharing-guide.html`. I opened it in my browser and tried the filter and the comparison table; both work.",
  },
} satisfies Record<ReplayCli, Record<string, string>>;

export function ChatActivityPreview({ initialWait = false, finished = false, live = null, expired = false }: {
  initialWait?: boolean;
  finished?: boolean;
  live?: ReplayCli | null;
  /** The live steps are gone (an hour on, or the agent computer restarted): the card has only the note. */
  expired?: boolean;
}) {
  const [fixtureReady, setFixtureReady] = React.useState(false);
  const replayStarted = React.useRef(0);
  const replayFinished = React.useRef(false);
  const [locale, setLocale] = React.useState<Locale>(live ? "en" : "ja");
  const [stage, setStage] = React.useState(finished ? 6 : initialWait ? 5 : 3);
  const [playing, setPlaying] = React.useState(false);
  const [stopped, setStopped] = React.useState(false);
  const [narrow, setNarrow] = React.useState(false);
  const [dark, setDark] = React.useState(false);
  const [previewRun, setPreviewRun] = React.useState(0);
  const [scenario, setScenario] = React.useState<"answer" | "question" | "confirm" | "waiting">(initialWait || finished ? "waiting" : "answer");
  const [closingMessage, setClosingMessage] = React.useState(false);
  const [multiSelect, setMultiSelect] = React.useState(false);
  const [answerMessage, setAnswerMessage] = React.useState("");
  const questionFixture = React.useRef<QuestionFixture>({ status: "pending", answer: null });
  const pane = React.useRef<HTMLDivElement>(null);
  const isRunning = stage < 5 && !stopped;
  const text = copy[locale];
  const isQuestion = scenario === "question" || scenario === "confirm";
  const liveReplay = live && scenario === "waiting";
  const waiting = scenario === "waiting" && !stopped && stage === 5;
  const messages = React.useMemo<Message[]>(() => scenario === "waiting" ? [
    { id: "user", role: "user", content: live ? LIVE[live].ask : withPreviewFolder(text.codingRequest) },
    ...(stage >= 1 ? [call("run", live ? LIVE[live].command : "claude -p 'Run the tests'")] : []),
    ...(stage >= 2 ? [result("run", { pid: "123" })] : []),
    ...(live && stage >= 3 ? [
      { id: "watch", role: "assistant" as const, toolCalls: [{ id: "watch", type: "function" as const, function: { name: "background_follow_up", arguments: JSON.stringify({ pid: "123", ...(live === "claude" && { claudeActivity: true }) }) } }] },
      result("watch", { status: "watching", activityId: REPLAY_ACTIVITY, activityCli: live }),
    ] : []),
    ...(stopped ? [{ id: "stop", role: "assistant" as const, content: AGENT_OS_STOPPED_RUN_MARKER }] : []),
    ...(stage >= 4 ? [{ id: "reply", role: "assistant" as const, content: live ? LIVE[live].started : text.codingReply }] : []),
    ...(stage >= 6 ? [
      { id: "finished", role: "user" as const, content: processFollowUpPrompt({
        locale, note: null, process: {
          ...(live && { claudeActivity: { id: REPLAY_ACTIVITY, status: "finished" as const, cli: live, counts: replayCounts(live) } }), pid: "123",
          command: live ? LIVE[live].command : "claude -p 'Run the tests'", exitCode: 0,
          startedAt: "2026-12-01T04:00:00Z", endedAt: live ? "2026-12-01T04:07:30Z" : "2026-12-01T04:02:00Z",
          stdoutTail: live === "codex"
            ? "$ node scripts/check-links.mjs sharing-guide/ChatGPT-sharing-guide.html --strict\nTo-do list 3/4\nDone. The guide is in sharing-guide/ChatGPT-sharing-guide.html."
            : live === "claude"
              ? "Edited src/lib/slug.ts\n$ npm test -- src/lib/slug.test.ts\nSubagent Review the fix\nResult: session_id 6c0e1f2a-5b7d-4c3e-9a1b-2d4f6e8a0c1b, is_error false, permission_denials 0"
              : "18 tests passed",
          ...(live === "claude" && { lastMessage: CLAUDE_REPORT }),
          stderrTail: "", truncated: Boolean(live),
        },
      }) },
      { id: "report", role: "assistant" as const, content: live ? LIVE[live].report : text.codingResult },
    ] : []),
  ] : [
    // The real transcript stamps this from the run row (or the send's own stream).
    { id: "user", role: "user", content: text.request, runDurationMs: 232_000 } as Message,
    { id: "intro", role: "assistant", content: text.intro },
    ...(stage >= 1 ? [call("verify", "lark-cli auth status")] : []),
    ...(stage >= 2 ? [result("verify", { bot: "SFA", verified: true, exit_code: 0 }), { id: "progress", role: "assistant" as const, content: text.progress }] : []),
    ...(scenario === "answer" ? [
      ...(stage >= 3 ? [call("search", "lark-cli base records list --fields store_name,record_id")] : []),
      ...(stage >= 4 ? [result("search", { rows: 468, exit_code: 0 }), { id: "answer", role: "assistant", content: stage === 4 ? text.answer.split("\n")[0] : text.answer, createdAt: ANSWERED_AT } as Message] : []),
    ] : [
      ...(stage >= 3 ? [
        { id: "question-context", role: "assistant" as const, content: text.questionContext },
        { id: "question", role: "assistant" as const, content: "", toolCalls: [{ id: "question", type: "function" as const, function: { name: "ask_user", arguments: JSON.stringify({
          header: "Report", question: scenario === "confirm" ? text.confirmation : text.question,
          options: (scenario === "confirm" ? [text.confirm] : text.options).map((label) => ({ label })),
          multi_select: scenario !== "confirm" && multiSelect, allow_free_text: scenario !== "confirm",
        }) } }] },
      ] : []),
      ...(stage >= 4 ? [result("question", { question_id: QUESTION_ID })] : []),
      ...(stage >= 4 && closingMessage ? [{ id: "answer", role: "assistant" as const, content: text.questionClosing }] : []),
      ...(answerMessage ? [{ id: "user-answer", role: "user" as const, content: answerMessage }, { id: "followup", role: "assistant" as const, content: text.reply }] : []),
    ]),
    ...(stopped ? [{ id: "stopped", role: "assistant" as const, content: AGENT_OS_STOPPED_RUN_MARKER }] : []),
  ], [stage, stopped, text, scenario, closingMessage, multiSelect, answerMessage, live, locale]);

  // What the chat page builds from stored tool calls, so the answer's caption
  // opens the question it answers.
  const askedQuestions = React.useMemo(() => {
    const map = new Map<string, AgentQuestionPayload>();
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      for (const call of message.toolCalls ?? []) {
        if (call.function.name !== "ask_user") continue;
        const question = questionFromToolArgs(JSON.parse(call.function.arguments));
        if (question) map.set(answerTopicKey(question), question);
      }
    }
    return map;
  }, [messages]);

  // Only the preview's question and recorded activity use fixture responses.
  React.useEffect(() => {
    const originalFetch = window.fetch;
    const fixtureFetch: typeof window.fetch = async (input, init) => {
      const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
      if (live && path === REPLAY_PATH) {
        if (expired) return new Response(null, { status: 410 });
        if (!replayStarted.current) replayStarted.current = Date.now();
        return replayCodingActivity(live, replayStarted.current, () => replayFinished.current, () => setStage(6), init?.signal);
      }
      if (path.endsWith("/api/chat/sessions/research/coding-info")) return Response.json(PREVIEW_CODING_INFO);
      if (path === `/api/agent-questions/${QUESTION_ID}`) return Response.json({ question: questionFixture.current });
      if (path === `/api/agent-questions/${QUESTION_ID}/answer`) {
        questionFixture.current = { status: "answered", answer: JSON.parse(String(init?.body)) as AgentQuestionAnswer };
        return Response.json({ question: questionFixture.current });
      }
      return originalFetch(input, init);
    };
    window.fetch = fixtureFetch;
    setFixtureReady(true);
    return () => { if (window.fetch === fixtureFetch) window.fetch = originalFetch; };
  }, [live, expired]);

  function resetQuestion() {
    replayStarted.current = 0;
    replayFinished.current = false;
    questionFixture.current = { status: "pending", answer: null };
    setAnswerMessage("");
    setPreviewRun((value) => value + 1);
  }

  React.useEffect(() => {
    if (!playing) return;
    if (stage >= 5) { setPlaying(false); return; }
    const timer = setTimeout(() => setStage((value) => value + 1), 1800);
    return () => clearTimeout(timer);
  }, [playing, stage]);

  const controls = "inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <main className={`${dark ? "dark " : ""}min-h-screen bg-background px-4 py-10 text-foreground sm:px-8`}>
      <div className="mx-auto max-w-4xl">
        <div className="mb-7 flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Agent OS · Design preview</p>
            <h1 className="text-xl font-medium tracking-tight">{liveReplay && live ? `${LIVE[live].tool} at work` : "Chat activity"}</h1>
            <p className="mt-2 max-w-lg text-sm text-muted-foreground">{liveReplay && live ? `Follow ${LIVE[live].tool} step by step. The card folds when the run is done.` : "Follow each step live. When the reply finishes, the activity folds away and the answer stays."}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Preview scenario" className={controls} value={scenario} onChange={(event) => { resetQuestion(); setScenario(event.target.value as typeof scenario); setStage(5); setStopped(false); setPlaying(false); }}>
              <option value="waiting">Waiting for Claude Code</option><option value="answer">Final answer</option><option value="question">Ask user</option><option value="confirm">Confirmation</option>
            </select>
            <select aria-label="Preview language" className={controls} value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              <option value="en">English</option><option value="ja">日本語</option><option value="zh-CN">简体中文</option>
            </select>
            <button className={controls} aria-pressed={narrow} onClick={() => setNarrow((value) => !value)}>Narrow view</button>
            <button className={controls} aria-pressed={dark} onClick={() => setDark((value) => !value)}>Dark mode</button>
          </div>
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          <button className={controls} onClick={() => { resetQuestion(); setStage(liveReplay ? 5 : 0); setStopped(false); setPlaying(!liveReplay); }}><Play className="size-3" />Replay stream</button>
          <button className={controls} onClick={() => { replayFinished.current = true; setStage(scenario === "waiting" ? 6 : 5); setStopped(false); setPlaying(false); }}>{scenario === "waiting" ? "Finish session" : "Finish reply"}</button>
          <button className={controls} onClick={() => { setStage(3); setStopped(true); setPlaying(false); }}>Stopped reply</button>
          <button className={controls} onClick={() => { resetQuestion(); setStage(3); setStopped(false); setPlaying(false); }}><RotateCcw className="size-3" />Reset</button>
          <button className={controls} onClick={() => { if (pane.current) void revealMessage(pane.current, "progress", 3, messages.length, () => false); }}>Find progress message</button>
        </div>
        {isQuestion && <div className="mb-4 flex flex-wrap gap-4 text-xs text-muted-foreground">
          <label className="flex items-center gap-2"><input type="checkbox" checked={closingMessage} onChange={(event) => setClosingMessage(event.target.checked)} />Closing message after question</label>
          {scenario === "question" && <label className="flex items-center gap-2"><input type="checkbox" checked={multiSelect} onChange={(event) => { resetQuestion(); setMultiSelect(event.target.checked); }} />Allow multiple selections</label>}
        </div>}
        <LocaleProvider key={locale} initialLocale={locale}>
          {scenario === "waiting" && !live && <WaitingSidebarsPreview waiting={waiting} title={copy[locale].codingRequest} />}
          <CopilotKitProvider agents__unsafe_dev_only={agents} showDevConsole={false}>
            <AgentOsCopilotToolRenderers />
            <ChatComposerContext.Provider value={async (message) => { setAnswerMessage(message); }}>
            <AskUserTailQuestionContext.Provider value={isQuestion && stage >= 4 && !answerMessage ? QUESTION_ID : null}>
            <AskedQuestionsContext.Provider value={askedQuestions}>
            <CopilotRunStateContext.Provider key={previewRun} value={{ sessionId: live && fixtureReady ? REPLAY_SESSION : undefined, running: isRunning, cancelGeneration: stopped ? 1 : 0, latestToolCallId: latestActivityToolCallId(messages), dispatches: new Map() }}>
              <div ref={pane} className={`agent-os-composer-scope mx-auto flex h-[600px] flex-col overflow-hidden rounded-2xl border bg-background ${narrow ? "max-w-[360px]" : "w-full"}`}>
                <div className="flex items-center justify-between border-b px-6 py-4 text-sm font-medium"><span>{scenario === "waiting" ? (live ? LIVE[live].agent : "Claude Code Cody") : "Project Manager"}</span><span className="text-xs font-normal text-muted-foreground" role="status">{stopped ? "Stopped" : isRunning ? "Streaming" : waiting ? "Waiting" : "Complete"}</span></div>
                <ThreadScrollView>
                  <CopilotChatMessageView messages={messages} isRunning={isRunning} assistantMessage={AgentOsCopilotAssistantMessage} userMessage={AgentOsCopilotUserMessage}>
                    {renderStableThreadMessages}
                  </CopilotChatMessageView>
                </ThreadScrollView>
                <div className="m-4 rounded-xl border px-4 py-3 text-sm text-muted-foreground">{locale === "ja" ? "メッセージを入力…" : locale === "zh-CN" ? "输入消息…" : "Message your agent…"}</div>
              </div>
            </CopilotRunStateContext.Provider>
            </AskedQuestionsContext.Provider>
            </AskUserTailQuestionContext.Provider>
            </ChatComposerContext.Provider>
          </CopilotKitProvider>
        </LocaleProvider>
        <p className="mt-4 text-xs text-muted-foreground">{liveReplay ? "A replayed run with sample file names. It uses the same card as chat." : "Sample data only. This preview uses the chat components without making an agent run."}</p>
      </div>
    </main>
  );
}
