import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The suite is the card: the centerpiece is an app launcher — four app tiles
// (Gmail envelope, Calendar page, Docs sheet, Sheets chart) in a 2×2 grid,
// each carrying one of the four Google brand colors on a cool neutral
// surface. The one signature animation: the tiles lift in sequence, like a
// launcher cycling through the apps the operator is working. Beneath the grid,
// a strip of the multi-step workflow helpers it ships with.

type GwsProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  suiteTitle: string;
  flowsLabel: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("gws");

// Small smooth app icons for the launcher tiles — rounded shapes in the
// tile's accent color with paper cut-outs, sized for a launcher tile.

/** Gmail — an envelope with a paper flap. */
const ICON_MAIL = `<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3" fill="var(--gred)"/><path d="M5.5 8.5 12 13.5l6.5-5" fill="none" stroke="var(--paper)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Calendar — binder pegs, header band, a paper month grid. */
const ICON_CAL = `<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><path d="M8 3v3M16 3v3" fill="none" stroke="var(--gblue)" stroke-width="2.5" stroke-linecap="round"/><rect x="3" y="5" width="18" height="16" rx="3" fill="var(--gblue)"/><rect x="6" y="10" width="12" height="8" rx="2" fill="var(--paper)"/><path d="M6 13.5h12M10 10v8M14 10v8" fill="none" stroke="var(--gblue)" stroke-width="1.3"/></svg>`;

/** Docs — a page with text lines, the last one short. */
const ICON_DOC = `<svg viewBox="0 0 24 24" width="30" height="32" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="3" fill="var(--gyellow)"/><path d="M8 8h8M8 12h8M8 16h4.5" fill="none" stroke="var(--paper)" stroke-width="2" stroke-linecap="round"/></svg>`;

/** Sheets — a rising bar chart on a baseline. */
const ICON_CHART = `<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true"><rect x="4" y="13" width="4" height="6" rx="1.5" fill="var(--ggreen)"/><rect x="10" y="9" width="4" height="10" rx="1.5" fill="var(--ggreen)"/><rect x="16" y="5" width="4" height="14" rx="1.5" fill="var(--ggreen)"/><path d="M3.5 21h17" fill="none" stroke="var(--ggreen)" stroke-width="2" stroke-linecap="round"/></svg>`;

// Product names stay verbatim (English) in every locale, like the CLI ids.
const TILES = [
  { label: "Gmail", icon: ICON_MAIL },
  { label: "Calendar", icon: ICON_CAL },
  { label: "Docs", icon: ICON_DOC },
  { label: "Sheets", icon: ICON_CHART },
];

/** The `gws workflow` helper ids — CLI identifiers, verbatim across locales. */
const WORKFLOWS = [
  "standup-report",
  "meeting-prep",
  "email-to-task",
  "weekly-digest",
  "file-announce",
];

function render(s: GwsProfileStrings): string {
  const tiles = TILES.map(
    (t, i) =>
      `<div class="tile" style="--d:${(i * 1.15).toFixed(2)}s"><span class="icon">${t.icon}</span><span class="tl">${t.label}</span></div>`,
  ).join("");
  const flows = WORKFLOWS.map((w) => `<span class="flow">${w}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#202124;--muted:#5f6368;--paper:#ffffff;--card:#f1f3f4;--edge:#202124;--line:#dde1e6;--gblue:#4285f4;--gred:#ea4335;--gyellow:#f9ab00;--ggreen:#34a853;--blue-soft:#e8f0fe}
  html.dark{--ink:#e8eaed;--muted:#9aa0a6;--paper:#202124;--card:#17181b;--edge:#8a9097;--line:#343a41;--gblue:#8ab4f8;--gred:#f28b82;--gyellow:#fdd663;--ggreen:#81c995;--blue-soft:#1c2b41}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .suite{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
  .tile{display:flex;flex-direction:column;align-items:center;gap:7px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:12px 8px 9px;animation:lift 4.6s steps(1,end) infinite;animation-delay:var(--d)}
  .icon{height:34px;display:flex;align-items:center}
  .tl{font-size:11px;font-weight:700;letter-spacing:.04em}
  .flows{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px;font-size:11px;color:var(--muted)}
  .flow{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:1px 9px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--blue-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes lift{0%{transform:translate(-2px,-2px)}25%,100%{transform:translate(0,0)}}
  @media (prefers-reduced-motion:reduce){.tile{animation:none}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.suiteTitle}</h2>
<div class="suite">${tiles}</div>
<div class="flows"><span>${s.flowsLabel}</span>${flows}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const GWS_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Google Workspace Sam — the whole suite, operated",
    tagline: "Runs Gmail, Calendar, Drive, Docs, Sheets and more for your team.",
    about:
      "I operate Google Workspace end to end through the official Google Workspace CLI: triaging and answering mail, checking and booking calendars, finding and sharing Drive files, drafting Docs, updating Sheets. Reading is always safe — and before anything outward happens (an email sent, guests invited, a file shared, anything deleted), you see exactly what will go out and approve it.",
    suiteTitle: "One operator, every app",
    flowsLabel: "Built-in multi-step workflows",
    needTitle: "What I need from you",
    needs: [
      "A one-time Google connection — open the “Connect Google” card on my page and approve the browser consent.",
      "Your go-ahead before anything outward: sending mail, inviting guests, sharing files, or deleting.",
    ],
    askTitle: "Try asking",
    asks: [
      "Triage my unread email",
      "What's on my calendar tomorrow?",
      "Draft a doc from this thread",
    ],
  }),
  ja: render({
    headline: "Google Workspace Sam — スイート全体を、まとめて操作",
    tagline: "Gmail・Calendar・Drive・Docs・Sheets などをチームのために操作します。",
    about:
      "公式の Google Workspace CLI を通じて、Google Workspace を端から端まで操作します。メールのトリアージや返信、カレンダーの確認と予定の登録、Drive ファイルの検索と共有、Docs の下書き、Sheets の更新まで。読み取りはいつでも安全です。外向きの操作（メールの送信、ゲストの招待、ファイルの共有、削除）の前には、送信・変更される内容を必ず提示して承認をいただきます。",
    suiteTitle: "ひとりで、すべてのアプリを",
    flowsLabel: "組み込みの複数ステップワークフロー",
    needTitle: "必要なもの",
    needs: [
      "初回のみの Google 接続 — 私のページの「Connect Google」カードを開き、ブラウザの同意画面を承認してください。",
      "メール送信・ゲスト招待・ファイル共有・削除など、外向きの操作前の承認。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "未読メールをトリアージして",
      "明日の予定は？",
      "このスレッドからドキュメントを下書きして",
    ],
  }),
  "zh-CN": render({
    headline: "Google Workspace Sam — 整套办公套件，交给一位操作员",
    tagline: "为团队操作 Gmail、Calendar、Drive、Docs、Sheets 等。",
    about:
      "我通过官方 Google Workspace CLI 端到端地操作 Google Workspace：分拣和回复邮件、查看和预订日程、查找和共享 Drive 文件、起草 Docs、更新 Sheets。读取始终是安全的——而在任何对外操作发生之前（发送邮件、邀请来宾、共享文件、删除内容），你都会先看到将要发出的确切内容并批准。",
    suiteTitle: "一位操作员，覆盖每个应用",
    flowsLabel: "内置多步骤工作流",
    needTitle: "需要你提供什么",
    needs: [
      "一次性的 Google 连接——打开我页面上的「Connect Google」卡片，并在浏览器中批准授权。",
      "在发送邮件、邀请来宾、共享文件或删除内容等对外操作前，你的许可。",
    ],
    askTitle: "可以这样问",
    asks: ["帮我分拣未读邮件", "我明天的日程有什么？", "根据这个会话起草一份文档"],
  }),
};
