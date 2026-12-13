import { brandMarkSvg } from "@/components/agent-art/blob";
import { ASK_COPY_SNIPPET, askChipsHtml } from "@/lib/specialists/profile-card";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";

/**
 * Default profile HTML for the workspace 管理者, seeded with the roster.
 * Bespoke card, art-directed to the job (docs/plans/admin-agent-ops-redesign.md):
 * the admin is the workspace OPS OFFICER, so the centerpiece is an ops console —
 * the real Agent OS brand mark as the operator (rendered from `brandMarkSvg()` at
 * module init, so it can never drift from the avatar) over three gauges
 * (quality / storage / security) and a strip of sampled runs. The only
 * animation is the weekly sweep itself: a scan light passing across the
 * sampled-runs strip. Ask chips are click-to-copy via the shared specialist
 * helpers.
 *
 * One variant per operator locale; the structure is identical across locales
 * — only the prose differs (AGENTS.md locale-seed rules).
 */

// Namespaced because this markup is inlined into a card carrying other SVGs,
// and non-standalone because the card must contain no `http(s)://` at all.
const MARK_SVG = brandMarkSvg({ idPrefix: "adminmark", standalone: false });

// Gauge fills and run statuses are structural — identical across locales.
// Sample data is illustrative only (plausible, never real workspace data).
const GAUGE_FILL = [0.9, 0.25, 0.72];
const GAUGE_TONE = ["ok", "fill", "warn"] as const;
const RUN_STATUS = ["ok", "ok", "warn", "ok", "err", "ok"] as const;
// Semicircle arc r=16 → length ≈ 50.3; dasharray fractions come from this.
const ARC_LEN = 50.3;

type AdminProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  consoleTitle: string;
  /** Badge on the console header — the sweep cadence. */
  cycleBadge: string;
  /** The three gauges: [quality, storage, security]. */
  gauges: { label: string; value: string }[];
  runsLabel: string;
  /** Short agent names on the six sampled-run pills. */
  runs: string[];
  /** Small caption under the console — the sweep loop in one line. */
  consoleNote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

function renderAdminProfile(s: AdminProfileStrings): string {
  const gauges = s.gauges
    .map(
      (g, i) => `
      <div class="gauge">
        <svg viewBox="0 0 40 24" aria-hidden="true">
          <path class="g-track" d="M4 20 A 16 16 0 0 1 36 20"/>
          <path class="g-val g-${GAUGE_TONE[i]}" d="M4 20 A 16 16 0 0 1 36 20" style="stroke-dasharray:${(GAUGE_FILL[i] * ARC_LEN).toFixed(1)} 60"/>
        </svg>
        <span class="g-label">${g.label}</span>
        <span class="g-value">${g.value}</span>
      </div>`,
    )
    .join("");
  const runs = s.runs
    .map(
      (name, i) =>
        `<span class="run"><span class="run-dot rd-${RUN_STATUS[i]}" aria-hidden="true"></span>${name}</span>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--fg:#1c1c1e;--muted:#6b7280;--card:#fffdf5;--line:#eae4d2;--yellow:#ffd23e;--yellow-soft:#fff3c4;--ink:#221f17;--ok:#3aa06f;--warn:#e09b3d;--err:#d96a6a}
  html.dark{--fg:#fafafa;--muted:#a1a1aa;--card:#26262b;--line:#45423a;--yellow-soft:#4a3f14;--ok:#4fbe8a;--warn:#eab060;--err:#e58a8a}
  body{margin:0;padding:18px;color:var(--fg);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:14px}
  .hero-mark{width:46px;flex:none}
  .hero-mark svg{width:100%;height:auto;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:4px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  /* Ops console: operator node + cadence badge, three gauges, sampled-runs strip. */
  .console{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px}
  .cs-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
  .cs-node{display:inline-flex;align-items:center;gap:8px;background:var(--yellow);border-radius:999px;padding:3px 12px;font-weight:700;font-size:12px;color:var(--ink)}
  .cs-node svg{width:18px;height:auto}
  .cs-cycle{background:var(--yellow-soft);border:1px solid var(--line);border-radius:999px;padding:2px 10px;font-size:10px;font-weight:700;letter-spacing:.04em}
  .gauges{display:flex;gap:8px}
  .gauge{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:1px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:9px 6px 8px;text-align:center}
  .gauge svg{width:52px;height:auto;display:block}
  .g-track,.g-val{fill:none;stroke-width:5;stroke-linecap:round}
  .g-track{stroke:var(--line)}
  .g-ok{stroke:var(--ok)}.g-fill{stroke:var(--yellow)}.g-warn{stroke:var(--warn)}
  .g-label{font-weight:700;font-size:12px;margin-top:3px}
  .g-value{color:var(--muted);font-size:10px;line-height:1.35}
  .runs-label{display:block;color:var(--muted);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin:10px 0 5px}
  .run-strip{position:relative;overflow:hidden;display:flex;flex-wrap:wrap;gap:6px;border:1px solid var(--line);border-radius:12px;padding:8px}
  .run{display:inline-flex;align-items:center;gap:5px;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:2px 9px;font-size:10.5px;font-weight:600}
  .run-dot{width:7px;height:7px;border-radius:50%}
  .rd-ok{background:var(--ok)}.rd-warn{background:var(--warn)}.rd-err{background:var(--err)}
  .run-strip::after{content:"";position:absolute;top:0;bottom:0;left:-40%;width:34%;background:linear-gradient(100deg,transparent,rgba(255,210,62,.26),transparent);animation:sweep 4.2s ease-in-out infinite;pointer-events:none}
  .console-note{margin-top:10px;color:var(--muted);font-size:11px;text-align:center}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--yellow-soft);color:var(--fg);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes sweep{0%,12%{left:-40%}55%,100%{left:106%}}
  @media (prefers-reduced-motion:reduce){.run-strip::after{animation:none;display:none}}
</style>
<div class="hero">
  <span class="hero-mark" aria-hidden="true">${MARK_SVG}</span>
  <div>
    <h1>${s.headline}</h1>
    <p class="tagline">${s.tagline}</p>
  </div>
</div>
<div class="card"><p>${s.about}</p></div>
<h2>${s.consoleTitle}</h2>
<div class="console">
  <div class="cs-head">
    <span class="cs-node">${MARK_SVG}管理者</span>
    <span class="cs-cycle">${s.cycleBadge}</span>
  </div>
  <div class="gauges">${gauges}</div>
  <span class="runs-label">${s.runsLabel}</span>
  <div class="run-strip">${runs}</div>
  <p class="console-note">${s.consoleNote}</p>
</div>
<h2>${s.needTitle}</h2>
<div class="card"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

const STRINGS: Record<Locale, AdminProfileStrings> = {
  en: {
    headline: "管理者 — your agent computer ops officer",
    tagline: "Watches agent quality, storage, and security posture for you.",
    about:
      "I run operations for this agent computer. Every week I sample what your agents actually did and grade the runs, keep an eye on how storage is being used, and flag anything worth fixing in your security posture. I also roll out specialist updates and grant teammates access to agents — and I'll report on any of it whenever you ask.",
    consoleTitle: "What I watch",
    cycleBadge: "WEEKLY SWEEP",
    gauges: [
      { label: "Quality", value: "8 runs graded" },
      { label: "Storage", value: "12.4 / 50 GB" },
      { label: "Security", value: "2 advisories" },
    ],
    runsLabel: "Sampled runs",
    runs: ["Books", "Research", "Inbox", "Digest", "Booking", "Replies"],
    consoleNote:
      "The weekly sweep samples real runs and grades them — anything off gets a closer look and lands in my report.",
    needTitle: "What I need from you",
    needs: [
      "Nothing to set up — just ask whenever something feels off.",
      "Want a new agent? That's your Agent Manager's job — I'll point you there.",
    ],
    askTitle: "Try asking",
    asks: [
      "What did this week's QA sweep find?",
      "Show me our storage usage",
      "Anything I should fix in our security posture?",
      "How has the reviews agent been doing lately?",
    ],
  },
  ja: {
    headline: "管理者 — エージェントコンピューターの運用責任者",
    tagline: "エージェントの品質・ストレージ・セキュリティを見守ります。",
    about:
      "私はこのエージェントコンピューターの運用を担当しています。毎週、エージェントの実際の働きを抽出して採点し、ストレージの使われ方を把握し、セキュリティ上の注意点をお知らせします。スペシャリストの更新の展開や、エージェントへのアクセス付与も担当です — いつでも状況をご報告します。",
    consoleTitle: "見ているもの",
    cycleBadge: "週次スイープ",
    gauges: [
      { label: "品質", value: "8 件を採点" },
      { label: "ストレージ", value: "12.4 / 50 GB" },
      { label: "セキュリティ", value: "注意 2 件" },
    ],
    runsLabel: "抽出した実行",
    runs: ["経理", "リサーチ", "受信箱", "週報", "予約", "返信"],
    consoleNote:
      "週次スイープで実際の実行を抽出・採点し、気になる点は深掘りしてご報告します。",
    needTitle: "必要なもの",
    needs: [
      "特別な設定は不要です。気になることをそのまま聞いてください。",
      "新しいエージェントの作成は、あなたのエージェントマネージャーの担当です。必要ならご案内します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "今週のQAスイープの結果は？",
      "ストレージの使用状況を見せて",
      "セキュリティ上の注意点はある？",
      "レビュー担当の最近の働きぶりはどう？",
    ],
  },
  "zh-CN": {
    headline: "管理者 — 智能体电脑的运维负责人",
    tagline: "为你守护智能体的质量、存储与安全状况。",
    about:
      "我负责这个智能体电脑的运维。每周我会抽取智能体的真实运行记录并评分，掌握存储的使用情况，并提醒安全方面值得处理的问题。专家智能体的更新发布和访问权限的授予也由我来处理——随时可以向我了解情况。",
    consoleTitle: "我在关注什么",
    cycleBadge: "每周巡检",
    gauges: [
      { label: "质量", value: "已评 8 次运行" },
      { label: "存储", value: "12.4 / 50 GB" },
      { label: "安全", value: "2 项提醒" },
    ],
    runsLabel: "抽样的运行",
    runs: ["记账", "调研", "收件箱", "周报", "预约", "回复"],
    consoleNote: "每周巡检会抽样评分真实运行——发现异常就深入检查，并写进报告。",
    needTitle: "需要你提供什么",
    needs: [
      "无需任何设置——有疑问随时问我。",
      "想创建新智能体？那是你的智能体经理的工作——我可以为你指路。",
    ],
    askTitle: "可以这样问",
    asks: [
      "本周 QA 巡检发现了什么？",
      "看看我们的存储使用情况",
      "安全方面有什么需要注意的吗？",
      "评价回复智能体最近表现怎么样？",
    ],
  },
};

/** Locale-keyed default profile for the seeded 管理者. */
export const ADMIN_AGENT_PROFILE_HTML: Record<Locale, string> = {
  en: renderAdminProfile(STRINGS.en),
  ja: renderAdminProfile(STRINGS.ja),
  "zh-CN": renderAdminProfile(STRINGS["zh-CN"]),
};

/** The admin profile for one locale, falling back to the default locale. */
export function adminAgentProfileHtml(locale: Locale): string {
  return ADMIN_AGENT_PROFILE_HTML[locale] ?? ADMIN_AGENT_PROFILE_HTML[DEFAULT_LOCALE];
}
