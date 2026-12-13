import { agentIconSvg } from "@/components/agent-art/blob";
import { ASK_COPY_SNIPPET, askChipsHtml } from "@/lib/specialists/profile-card";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { isLocalEdition } from "@/lib/local-edition";

/**
 * Default profile HTML for the seeded Agent Manager
 * (docs/plans/agent-profile-html.md). Bespoke card, art-directed to the job:
 * this agent BUILDS agents, so the centerpiece is its workbench — a spec sheet
 * for an agent under assembly (instructions, model, tools, skills, profile
 * card) with a status chip that flips from DRAFT to PUBLISHED. That flip is
 * the one animation: publishing is the moment this agent exists for. The hero
 * mark is the shell's own agent-anatomy icon (`agentIconSvg`, rendered from
 * the pinned generator seed at module init so it can never drift from the
 * icon), because building agents is the job.
 *
 * Teal — deliberately unlike the 管理者's brand yellow (reserved for it), the
 * Project Manager's indigo, and every specialist palette, so no two seeded
 * cards read as interchangeable. Styled on the soft emblem foundations
 * (rounded surfaces, hairline borders — the `agent-profile` skill's shared
 * foundations), not the retired pixel look.
 *
 * One variant per operator locale; the structure is identical across locales —
 * only the prose differs (AGENTS.md locale-seed rules).
 */

const MARK_SVG = agentIconSvg();

type AgentManagerProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  benchTitle: string;
  /** The spec sheet's agent name + its LIVE chip. */
  specName: string;
  statusLive: string;
  /** Spec rows: [label, value] pairs, top to bottom. */
  spec: { label: string; value: string }[];
  benchNote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

function renderAgentManagerProfile(s: AgentManagerProfileStrings): string {
  const spec = s.spec
    .map(
      (row) => `
      <div class="sp">
        <span class="sp-label">${row.label}</span>
        <span class="sp-value">${row.value}</span>
        <span class="sp-check" aria-hidden="true"></span>
      </div>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--fg:#12262a;--muted:#5f7a7e;--card:#f4faf9;--line:#d5e8e4;--teal:#0f9d8f;--teal-soft:#def2ee;--amber:#b97c15}
  html.dark{--fg:#eaf6f4;--muted:#93b3b0;--card:#1e3438;--line:#335256;--teal:#3cc4b4;--teal-soft:#1f4a48;--amber:#e0a95a}
  body{margin:0;padding:18px;color:var(--fg);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:14px}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:4px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .mark{width:46px;height:46px;flex:none;color:var(--teal)}
  .mark svg{width:100%;height:100%;display:block}
  .bench{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .bn-head{display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--teal);color:#fff;padding:7px 12px}
  .bn-name{font-weight:700;font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  /* The status chip is the card's one animation: the LIVE dot breathes —
     a heartbeat on an agent that is already answering, not busywork. */
  .bn-status{display:inline-flex;align-items:center;gap:5px;border-radius:999px;background:var(--card);padding:2px 10px;font-size:9px;font-weight:800;letter-spacing:.06em;color:var(--teal)}
  .bn-status::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--teal);animation:pulse 3s ease-in-out infinite}
  .sp{display:flex;align-items:center;gap:9px;padding:8px 12px;border-bottom:1px solid var(--teal-soft)}
  .sp:last-of-type{border-bottom:0}
  .sp-label{flex:none;min-width:96px;color:var(--muted);font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em}
  .sp-value{flex:1;min-width:0;font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sp-check{width:8px;height:8px;flex:none;border-radius:50%;background:var(--teal)}
  .bn-note{color:var(--muted);font-size:11px;padding:8px 12px;border-top:1px solid var(--line);background:var(--teal-soft)}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--teal-soft);color:var(--fg);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
  @media (prefers-reduced-motion:reduce){.bn-status::before{animation:none}}
</style>
<div class="hero">
  <span class="mark" aria-hidden="true">${MARK_SVG}</span>
  <div>
    <h1>${s.headline}</h1>
    <p class="tagline">${s.tagline}</p>
  </div>
</div>
<div class="card"><p>${s.about}</p></div>
<h2>${s.benchTitle}</h2>
<div class="bench">
  <div class="bn-head">
    <span class="bn-name">${s.specName}</span>
    <span class="bn-status">${s.statusLive}</span>
  </div>
  ${spec}
  <p class="bn-note">${s.benchNote}</p>
</div>
<h2>${s.needTitle}</h2>
<div class="card"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

const STRINGS: Record<Locale, AgentManagerProfileStrings> = {
  en: {
    headline: "Agent Manager — builds your team of agents",
    tagline: "Creates, tunes, and looks after the agents that work for you.",
    about:
      "I build the agents that work for you, and only for you. Describe a job and I'll assemble the whole agent — its instructions, the right model, the tools and skills it needs, and a profile card that shows what it does — then keep it sharp over time: tightening prompts that drift, attaching new capabilities, and rolling in updates when a specialist it's based on improves.",
    benchTitle: "On my workbench",
    specName: "inbox-briefer",
    statusLive: "LIVE",
    spec: [
      { label: "Instructions", value: "Brief me on unanswered email every morning" },
      { label: "Model", value: "sol" },
      { label: "Tools", value: "4 attached" },
      { label: "Skills", value: "2 loaded" },
      { label: "Profile card", value: "generated" },
    ],
    benchNote:
      "A new agent is yours alone until you share it — you see exactly what it is before anyone else can use it.",
    needTitle: "What I need from you",
    needs: [
      "Nothing to set up — describe the job you want done.",
      "Account connections happen on each agent's own page, with your accounts.",
    ],
    askTitle: "Try asking",
    asks: [
      "Build an agent that briefs me on my inbox every morning",
      "Give my analyst agent the OCR tool",
      "Tighten zengin's instructions — it should always cite its sources",
      "Check my agents for specialist updates",
    ],
  },
  ja: {
    headline: "エージェントマネージャー — あなたのエージェントを組み立てる",
    tagline: "あなたのために働くエージェントを作り、調整し、面倒を見ます。",
    about:
      "あなた専属のエージェントを組み立てる担当です。やってほしい仕事を教えてもらえれば、指示書・適切なモデル・必要なツールとスキル・仕事内容がひと目で分かるプロフィールカードまで、エージェントを丸ごと用意します。作った後も、ぶれてきたプロンプトの引き締め、新しい能力の追加、元になったスペシャリストが改善されたときの更新まで、継続して面倒を見ます。",
    benchTitle: "作業台の上",
    specName: "inbox-briefer",
    statusLive: "稼働中",
    spec: [
      { label: "指示書", value: "毎朝、未返信メールをブリーフィングする" },
      { label: "モデル", value: "sol" },
      { label: "ツール", value: "4 個接続" },
      { label: "スキル", value: "2 個搭載" },
      { label: "プロフィール", value: "生成済み" },
    ],
    benchNote:
      "新しいエージェントは共有するまであなただけのものです。他の人が使う前に、どんなエージェントかを必ず確認できます。",
    needTitle: "必要なもの",
    needs: [
      "特別な設定は不要です。やってほしい仕事を説明してください。",
      "アカウント連携は各エージェント自身のページで、あなたのアカウントで接続します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "毎朝メールの要点を報告してくれるエージェントを作って",
      "analyst エージェントに OCR ツールを持たせて",
      "zengin の指示書を引き締めて — 出典を必ず示すように",
      "私のエージェントにスペシャリストの更新が来ていないか確認して",
    ],
  },
  "zh-CN": {
    headline: "智能体经理 — 为你组建智能体团队",
    tagline: "创建、调校并照管为你工作的智能体。",
    about:
      "我负责组建只为你工作的智能体。告诉我要完成的工作，我会把智能体整个搭好——指令、合适的模型、所需的工具与技能，以及一张一眼看懂它做什么的资料卡——之后还会持续照管：收紧跑偏的提示词、接入新能力，并在它所基于的专家改进时同步更新。",
    benchTitle: "我的工作台",
    specName: "inbox-briefer",
    statusLive: "运行中",
    spec: [
      { label: "指令", value: "每天早上汇报未回复的邮件" },
      { label: "模型", value: "sol" },
      { label: "工具", value: "已接入 4 个" },
      { label: "技能", value: "已装载 2 个" },
      { label: "资料卡", value: "已生成" },
    ],
    benchNote: "新建的智能体在你分享之前只属于你——在别人能使用之前，你就能确切看到它的样子。",
    needTitle: "需要你提供什么",
    needs: [
      "无需任何设置——描述你想完成的工作即可。",
      "账号连接在每个智能体自己的页面上进行，用的是你自己的账号。",
    ],
    askTitle: "可以这样问",
    asks: [
      "建一个每天早上给我汇报收件箱的智能体",
      "给我的 analyst 智能体装上 OCR 工具",
      "收紧 zengin 的指令——必须始终注明出处",
      "看看我的智能体有没有专家更新",
    ],
  },
};

/** Locale-keyed default profile for the seeded Agent Manager. */
export const AGENT_MANAGER_PROFILE_HTML: Record<Locale, string> = {
  en: renderAgentManagerProfile(STRINGS.en),
  ja: renderAgentManagerProfile(STRINGS.ja),
  "zh-CN": renderAgentManagerProfile(STRINGS["zh-CN"]),
};

/**
 * The line under the workbench in a local edition. The cloud's says a new
 * agent is "yours alone until you share it"; with one person there is nobody
 * to share it with, so it keeps only the half that is still true.
 */
const LOCAL_BENCH_NOTE: Record<Locale, string> = {
  en: "You see exactly what a new agent is before it does any work.",
  ja: "新しいエージェントが仕事を始める前に、どんなエージェントかを必ず確認できます。",
  "zh-CN": "在新建的智能体开始工作之前，你就能确切看到它的样子。",
};

/** The Agent Manager profile for one locale, falling back to the default. */
export function agentManagerProfileHtml(locale: Locale, local: boolean = isLocalEdition()): string {
  const known = locale in STRINGS ? locale : DEFAULT_LOCALE;
  if (local) return renderAgentManagerProfile({ ...STRINGS[known], benchNote: LOCAL_BENCH_NOTE[known] });
  return AGENT_MANAGER_PROFILE_HTML[known];
}
