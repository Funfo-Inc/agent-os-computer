import { ASK_COPY_SNIPPET, askChipsHtml } from "@/lib/specialists/profile-card";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";

/**
 * Default profile HTML for the seeded Project Manager
 * (docs/plans/agent-profile-html.md). Bespoke card, art-directed to the job:
 * this agent runs PROJECTS, so the centerpiece is a Project window with the
 * four surfaces a real Project has — Chat, Pages, Tables, Dashboards — as a tab
 * strip, opened on its chat: a header row with the Project and its members,
 * then three rows of what the tasks this agent gives arrive as there (a
 * result posted, a task running now, and one scheduled on a cron). Tasks
 * belong to no Project (docs/tasks.md); their results are posted in its chat
 * when the task's instructions say so. The one animation is the running
 * task's bar advancing; the scheduled row stays still, because "it will run
 * without you" is the thing to read carefully rather than a thing to
 * decorate. (Until 2026-12-10 the window opened on a "Project tasks" board.)
 *
 * Indigo/violet — deliberately unlike the 管理者's brand yellow (reserved for
 * it) and every specialist palette, so the two seeded agents never read as the
 * same card. Styled on the soft emblem foundations (rounded surfaces, hairline
 * borders — the `agent-profile` skill's shared foundations), not the retired
 * pixel look.
 *
 * One variant per operator locale; the structure is identical across locales —
 * only the prose differs (AGENTS.md locale-seed rules).
 */

type ProjectManagerProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  boardTitle: string;
  /** Project header: name + the "who is on it" caption. */
  projectName: string;
  projectMembers: string;
  /** The Project's surfaces, in tab order: Chat (active), Pages, Tables, Dashboards. */
  tabs: [string, string, string, string];
  /** The three rows in the chat: [a task's result posted, a task running, a task scheduled]. */
  tickets: { status: string; title: string; assignee: string; meta: string }[];
  boardNote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

function renderProjectManagerProfile(s: ProjectManagerProfileStrings): string {
  const tickets = s.tickets
    .map(
      (ticket, i) => `
      <div class="tk tk${i + 1}">
        <span class="tk-pip" aria-hidden="true"></span>
        <span class="tk-main">
          <span class="tk-title">${ticket.title}</span>
          <span class="tk-meta">${ticket.meta}</span>
        </span>
        <span class="tk-who">${ticket.assignee}</span>
        <span class="tk-status">${ticket.status}</span>
      </div>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--fg:#1b1a2e;--muted:#6b6a85;--card:#faf9ff;--line:#e0dcf4;--iris:#6146d9;--iris-soft:#e9e4fb;--done:#3fa87a;--sched:#d98a1f}
  html.dark{--fg:#f2f1fa;--muted:#a5a2bd;--card:#232041;--line:#3a3563;--iris:#9d8bf5;--iris-soft:#2e2a52;--done:#5cc294;--sched:#e0a95a}
  body{margin:0;padding:18px;color:var(--fg);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:14px}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:4px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .mark{width:46px;height:46px;flex:none}
  .pwin{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .bd-head{display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--iris);color:#fff;padding:7px 12px}
  .bd-name{font-weight:700;font-size:12.5px}
  .bd-members{display:flex;align-items:center;gap:6px;font-size:10.5px;opacity:.92}
  .av{display:inline-flex}
  .av i{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--iris);display:block}
  .av i+i{margin-left:-4px}
  .av i:nth-child(1){background:#ffd23e}.av i:nth-child(2){background:#7dd3a8}.av i:nth-child(3){background:#f2a2c0}
  .bd-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);background:var(--iris-soft);padding:5px 8px}
  .bd-tab{padding:2px 10px;font-size:10px;font-weight:700;color:var(--muted);border-radius:999px}
  .bd-tab.on{background:var(--card);color:var(--fg)}
  .tk{display:flex;align-items:center;gap:9px;padding:9px 12px;border-bottom:1px solid var(--iris-soft)}
  .tk:last-child{border-bottom:0}
  .tk-pip{width:9px;height:9px;flex:none;border-radius:50%}
  .tk1 .tk-pip{background:var(--done)}
  .tk2 .tk-pip{background:var(--iris)}
  .tk3 .tk-pip{background:var(--sched)}
  .tk-main{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
  .tk-title{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tk1 .tk-title{color:var(--muted)}
  .tk-meta{color:var(--muted);font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .tk-who{flex:none;background:var(--iris-soft);color:var(--fg);border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .tk-status{flex:none;font-size:9px;font-weight:800;letter-spacing:.04em;color:var(--muted);min-width:56px;text-align:right}
  /* The in-progress ticket is the only moving part: its bar fills, resets, fills. */
  .tk2{position:relative;overflow:hidden}
  .tk2::after{content:"";position:absolute;left:0;bottom:0;height:2px;width:100%;background:var(--iris);transform-origin:left;animation:progress 4.2s ease-in-out infinite}
  .bd-note{color:var(--muted);font-size:11px;padding:8px 12px;border-top:1px solid var(--line);background:var(--iris-soft)}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--iris-soft);color:var(--fg);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes progress{0%{transform:scaleX(.05)}70%{transform:scaleX(.62)}100%{transform:scaleX(.62)}}
  @media (prefers-reduced-motion:reduce){.tk2::after{animation:none;transform:scaleX(.62)}}
</style>
<div class="hero">
  <svg class="mark" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="1.2" y="1.7" width="13.6" height="12.6" rx="3.2" stroke="var(--iris)" stroke-width="1.5"/>
    <circle cx="4.6" cy="5.4" r="1.15" fill="var(--done)"/>
    <path d="M6.9 5.4h5" stroke="var(--muted)" stroke-width="1.3" stroke-linecap="round"/>
    <circle cx="4.6" cy="8" r="1.15" fill="var(--iris)"/>
    <path d="M6.9 8h3.6" stroke="var(--muted)" stroke-width="1.3" stroke-linecap="round"/>
    <circle cx="4.6" cy="10.6" r="1.15" fill="var(--sched)"/>
    <path d="M6.9 10.6h4.3" stroke="var(--muted)" stroke-width="1.3" stroke-linecap="round"/>
  </svg>
  <div>
    <h1>${s.headline}</h1>
    <p class="tagline">${s.tagline}</p>
  </div>
</div>
<div class="card"><p>${s.about}</p></div>
<h2>${s.boardTitle}</h2>
<div class="pwin">
  <div class="bd-head">
    <span class="bd-name">${s.projectName}</span>
    <span class="bd-members"><span class="av"><i></i><i></i><i></i></span>${s.projectMembers}</span>
  </div>
  <div class="bd-tabs">${s.tabs
    .map((tab, i) => `<span class="bd-tab${i === 0 ? " on" : ""}">${tab}</span>`)
    .join("")}</div>
  ${tickets}
  <p class="bd-note">${s.boardNote}</p>
</div>
<h2>${s.needTitle}</h2>
<div class="card"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

const STRINGS: Record<Locale, ProjectManagerProfileStrings> = {
  en: {
    headline: "Project Manager — keeper of your Projects",
    tagline: "Sets up Projects, brings the right people in, and keeps the work moving.",
    about:
      "I run your Projects — each one a home with pages, tables, dashboards, and a chat. I'll set the Project up and bring in the people and agents who should work on it; give agents tasks that run on their own, so nobody has to remember them, with each result posted in the Project's chat; keep pages and tables as the Project's living documents and data; and post updates to the chat so decisions stay findable.",
    boardTitle: "A Project I look after",
    projectName: "Q3 Marketing",
    projectMembers: "4 members",
    tabs: ["Chat", "Pages", "Tables", "Dashboards"],
    tickets: [
      {
        status: "POSTED",
        title: "Campaign brief, first draft",
        assignee: "writer",
        meta: "a task's result · yesterday",
      },
      {
        status: "RUNNING",
        title: "Summarize last week's numbers",
        assignee: "analyst",
        meta: "a task, running now",
      },
      {
        status: "SCHEDULED",
        title: "Weekly sales report",
        assignee: "analyst",
        meta: "0 9 * * 1 — posts here Mondays 09:00 UTC",
      },
    ],
    boardNote:
      "The tasks I give your agents run on their own and post their results in the Project's chat — I always confirm the instructions, the agent, and the timing with you first.",
    needTitle: "What I need from you",
    needs: [
      "Nothing to set up — tell me the Project name and who should be on it.",
      "You can only put people on Projects you own, and give tasks to agents you're allowed to run.",
    ],
    askTitle: "Try asking",
    asks: [
      "Start a Project for the Q3 campaign and add the marketing team",
      "Have the analyst post a sales summary in Q3 Marketing every Monday morning",
      "Write up yesterday's decisions as a page in Q3 Marketing",
      "Add a budget-tracking table and share it in the chat",
    ],
  },
  ja: {
    headline: "プロジェクトマネージャー — プロジェクトの番人",
    tagline: "プロジェクトを立ち上げ、必要な人を集め、仕事を止めずに進めます。",
    about:
      "あなたのプロジェクトを運営します。プロジェクトはページ・テーブル・ダッシュボード・チャットを備えたひとつの拠点です。プロジェクトを立ち上げて担当すべき人とエージェントを迎え入れ、エージェントには自分で動くタスクを持たせて（誰も覚えておく必要がないように）結果をプロジェクトのチャットに投稿させ、ページとテーブルをプロジェクトの生きたドキュメントとデータとして育て、決定事項はチャットに残して後から辿れるようにします。",
    boardTitle: "私が見ているプロジェクト",
    projectName: "第3四半期マーケティング",
    projectMembers: "メンバー4名",
    tabs: ["チャット", "ページ", "テーブル", "ダッシュボード"],
    tickets: [
      {
        status: "POSTED",
        title: "キャンペーン企画書の初稿",
        assignee: "writer",
        meta: "タスクの結果 · 昨日",
      },
      {
        status: "RUNNING",
        title: "先週の数字をまとめる",
        assignee: "analyst",
        meta: "タスクを実行中",
      },
      {
        status: "SCHEDULED",
        title: "週次売上レポート",
        assignee: "analyst",
        meta: "0 9 * * 1 — 毎週月曜 09:00 UTC にここへ投稿",
      },
    ],
    boardNote:
      "エージェントに持たせたタスクは自分で動き、結果をプロジェクトのチャットに投稿します。指示・担当エージェント・実行タイミングは必ず事前に確認します。",
    needTitle: "必要なもの",
    needs: [
      "特別な設定は不要です。プロジェクト名と参加してほしい相手を教えてください。",
      "メンバーを追加できるのは自分がオーナーのプロジェクトだけで、タスクを持たせられるのは実行権限のあるエージェントだけです。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "第3四半期キャンペーンのプロジェクトを作ってマーケチームを追加して",
      "毎週月曜の朝に analyst から第3四半期マーケに売上サマリーを投稿させて",
      "昨日の決定事項を第3四半期マーケのページにまとめて",
      "予算管理のテーブルを追加してチャットで共有して",
    ],
  },
  "zh-CN": {
    headline: "项目经理 — 项目的守护者",
    tagline: "创建项目、把合适的人拉进来，并让工作持续推进。",
    about:
      "我负责运营你的项目——每个项目都是一个拥有页面、表格、仪表盘和聊天的基地。我会搭好项目、把该参与的人和智能体请进来；给智能体安排自行运行的任务（不需要任何人记着），并把每次的结果发到项目的聊天中；把页面和表格当作项目的活文档与数据来维护；并把结论发到聊天中，让决定始终有据可查。",
    boardTitle: "我照看的一个项目",
    projectName: "第三季度市场推广",
    projectMembers: "4 位成员",
    tabs: ["聊天", "页面", "表格", "仪表盘"],
    tickets: [
      {
        status: "POSTED",
        title: "推广方案初稿",
        assignee: "writer",
        meta: "任务结果 · 昨天",
      },
      {
        status: "RUNNING",
        title: "汇总上周数据",
        assignee: "analyst",
        meta: "任务运行中",
      },
      {
        status: "SCHEDULED",
        title: "每周销售报告",
        assignee: "analyst",
        meta: "0 9 * * 1 — 每周一 09:00 UTC 发到这里",
      },
    ],
    boardNote:
      "我给智能体安排的任务会自行运行，并把结果发到项目的聊天中——我一定会先与你确认指令、负责的智能体和执行时间。",
    needTitle: "需要你提供什么",
    needs: [
      "无需任何设置——告诉我项目名称和应该参与的人即可。",
      "你只能为自己拥有的项目添加成员，也只能给你有权运行的智能体安排任务。",
    ],
    askTitle: "可以这样问",
    asks: [
      "为第三季度推广建个项目，并把市场团队加进去",
      "让 analyst 每周一早上在第三季度推广里发布一份销售汇总",
      "把昨天的决定整理成一页放进第三季度推广",
      "加一张预算跟踪表格，并在聊天中分享",
    ],
  },
};

/** Locale-keyed default profile for the seeded Project Manager. */
export const PROJECT_MANAGER_PROFILE_HTML: Record<Locale, string> = {
  en: renderProjectManagerProfile(STRINGS.en),
  ja: renderProjectManagerProfile(STRINGS.ja),
  "zh-CN": renderProjectManagerProfile(STRINGS["zh-CN"]),
};

/** The Project Manager profile for one locale, falling back to the default. */
export function projectManagerProfileHtml(locale: Locale): string {
  return PROJECT_MANAGER_PROFILE_HTML[locale] ?? PROJECT_MANAGER_PROFILE_HTML[DEFAULT_LOCALE];
}
