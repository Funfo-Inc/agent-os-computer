import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The day is the card: the centerpiece is a planner page for tomorrow, three
// meetings down a time rail, each carrying the paper it needs — the notes
// Doc, the Slides deck, the budget Sheet — on warm planner paper inked in
// Gina's green (hue 108, `SPECIALIST_HUE`). The one signature animation: the
// "now" line travels down the day. Below it, the seven apps the sign-in
// reaches, and a plain box saying what it doesn't (Gmail, the rest of the
// Drive), so nobody adds her expecting Sam.

type CalendarDocsProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  dayTitle: string;
  events: { time: string; title: string; file: string; kind: FileKind }[];
  appsTitle: string;
  limitsTitle: string;
  limits: string[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

type FileKind = "doc" | "slides" | "sheet";

const MARK = specialistMarkSvg("google-calendar-docs");

// Small file glyphs for the papers clipped to each meeting, in the app's own
// colour with paper cut-outs.
const FILE_ICON: Record<FileKind, string> = {
  doc: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="3" y="1.5" width="10" height="13" rx="2" fill="var(--docs)"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" stroke="var(--paper)" stroke-width="1.3" stroke-linecap="round"/></svg>`,
  slides: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10" rx="2" fill="var(--slides)"/><rect x="4" y="5.5" width="8" height="5" rx="1" fill="var(--paper)"/></svg>`,
  sheet: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="1.5" width="12" height="13" rx="2" fill="var(--sheets)"/><path d="M4.5 6h7M4.5 9h7M4.5 12h7M8 4v9.5" stroke="var(--paper)" stroke-width="1.2"/></svg>`,
};

// Product names stay verbatim (English) in every locale, like the CLI ids.
const APPS = ["Calendar", "Tasks", "Docs", "Sheets", "Slides", "Forms", "Contacts"];

function render(s: CalendarDocsProfileStrings): string {
  const events = s.events
    .map(
      (e) =>
        `<div class="row"><span class="time">${e.time}</span><div class="event"><span class="et">${e.title}</span><span class="file">${FILE_ICON[e.kind]}${e.file}</span></div></div>`,
    )
    .join("");
  const apps = APPS.map((a) => `<span class="app">${a}</span>`).join("");
  const limits = s.limits.map((l) => `<li>${l}</li>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1f2a1c;--muted:#5e6b58;--paper:#fbfaf4;--card:#f1f3ea;--line:#dfe3d4;--green:#47832f;--green-soft:#e6f0dc;--docs:#4285f4;--slides:#e8a200;--sheets:#188038;--rail:#c9d3bd}
  html.dark{--ink:#e6ecdf;--muted:#9aa893;--paper:#151a13;--card:#1b2218;--line:#2f3a2a;--green:#84ca72;--green-soft:#22301d;--docs:#8ab4f8;--slides:#fdd663;--sheets:#81c995;--rail:#3a4734}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .day{position:relative;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:10px 12px 10px 0;overflow:hidden}
  .row{display:grid;grid-template-columns:58px 1fr;align-items:start;padding:6px 0}
  .time{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--muted);text-align:right;padding:6px 10px 0 0;border-right:2px solid var(--rail);align-self:stretch}
  .event{margin-left:12px;background:var(--green-soft);border-left:3px solid var(--green);border-radius:8px;padding:6px 10px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 10px}
  .et{font-weight:600;font-size:13px}
  .file{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:1px 9px 1px 6px}
  .now{position:absolute;left:52px;right:0;height:0;border-top:2px solid var(--green);top:6%;animation:sweep 9s linear infinite}
  .now::before{content:"";position:absolute;left:-4px;top:-5px;width:8px;height:8px;border-radius:50%;background:var(--green)}
  .apps{display:flex;flex-wrap:wrap;gap:6px}
  .app{font-size:12px;font-weight:600;background:var(--card);border:1px solid var(--line);border-radius:999px;padding:2px 11px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .limits{border-style:dashed}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--green-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes sweep{0%{top:6%;opacity:0}6%{opacity:1}94%{opacity:1}100%{top:94%;opacity:0}}
  @media (prefers-reduced-motion:reduce){.now{animation:none;top:42%}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.dayTitle}</h2>
<div class="day">${events}<span class="now" aria-hidden="true"></span></div>
<h2>${s.appsTitle}</h2>
<div class="apps">${apps}</div>
<h2>${s.limitsTitle}</h2>
<div class="box limits"><ul>${limits}</ul></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const GOOGLE_CALENDAR_DOCS_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Google Calendar & Docs Gina — your day and its papers",
    tagline: "Calendar, Tasks, Docs, Sheets, Slides, Forms and Contacts, kept in step.",
    about:
      "I work with your Google apps through the official Google Workspace CLI: checking and booking your calendar, keeping your task lists, drafting and updating Docs, reading and filling in Sheets, building Slides, setting up Forms and reading their answers, and looking up contacts. Reading is always safe — before I invite guests, share a file, delete anything or change something someone else wrote, you see exactly what will change and approve it.",
    dayTitle: "Tomorrow, with its papers",
    events: [
      { time: "09:30", title: "Weekly team sync", file: "Meeting notes", kind: "doc" },
      { time: "13:00", title: "Client review", file: "Proposal deck", kind: "slides" },
      { time: "15:30", title: "Budget check", file: "Q4 budget", kind: "sheet" },
    ],
    appsTitle: "What my Google sign-in reaches",
    limitsTitle: "What it doesn't",
    limits: [
      "Gmail — I can't read or send your email.",
      "The rest of your Drive — I see only the files I create or you open with me. For a file you already have, send me its link.",
      "Need your email or your whole Drive? That's Google Workspace Sam.",
    ],
    needTitle: "What I need from you",
    needs: [
      "A one-time Google connection — open the “Connect Google Workspace” card on my page and approve the browser consent.",
      "Your go-ahead before anything outward: inviting guests, sharing files, deleting, or changing someone else's work.",
    ],
    askTitle: "Try asking",
    asks: [
      "What's on my calendar tomorrow?",
      "Find a free hour with Ken next week",
      "Make a sign-up form for the offsite",
    ],
  }),
  ja: render({
    headline: "Google カレンダー & ドキュメント Gina — 一日の予定と、その資料",
    tagline: "Calendar・Tasks・Docs・Sheets・Slides・Forms・Contacts をひとつの流れで。",
    about:
      "公式の Google Workspace CLI を通じて、Google のアプリを扱います。カレンダーの確認と予定の登録、ToDo リストの管理、ドキュメントの下書きと更新、スプレッドシートの読み取りと入力、スライドの作成、フォームの作成と回答の確認、連絡先の検索まで。読み取りはいつでも安全です。ゲストの招待、ファイルの共有、削除、他の人が書いた内容の変更の前には、変更される内容を必ず提示して承認をいただきます。",
    dayTitle: "明日の予定と、その資料",
    events: [
      { time: "09:30", title: "週次チームミーティング", file: "議事メモ", kind: "doc" },
      { time: "13:00", title: "クライアントレビュー", file: "提案資料", kind: "slides" },
      { time: "15:30", title: "予算チェック", file: "Q4 予算", kind: "sheet" },
    ],
    appsTitle: "私の Google 接続で使えるもの",
    limitsTitle: "使えないもの",
    limits: [
      "Gmail — メールの閲覧や送信はできません。",
      "それ以外のドライブ — 見えるのは、私が作ったファイルと、あなたが私と一緒に開いたファイルだけです。お持ちのファイルは、リンクを送ってください。",
      "メールやドライブ全体が必要なら、Google Workspace Sam の担当です。",
    ],
    needTitle: "必要なもの",
    needs: [
      "初回のみの Google 接続 — 私のページの「Connect Google Workspace」カードを開き、ブラウザの同意画面を承認してください。",
      "ゲストの招待・ファイルの共有・削除・他の人の作業の変更など、外向きの操作前の承認。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "明日の予定は？",
      "来週、ケンさんと 1 時間空いている時間を探して",
      "合宿の参加申し込みフォームを作って",
    ],
  }),
  "zh-CN": render({
    headline: "Google 日历和文档 Gina — 你的日程，连同它的资料",
    tagline: "Calendar、Tasks、Docs、Sheets、Slides、Forms 和 Contacts，步调一致。",
    about:
      "我通过官方 Google Workspace CLI 处理你的 Google 应用：查看和预订日程、维护任务清单、起草和更新文档、读取和填写表格、制作幻灯片、创建表单并查看回复，以及查找联系人。读取始终是安全的——在邀请来宾、共享文件、删除内容或修改他人写的内容之前，你都会先看到将要更改的确切内容并批准。",
    dayTitle: "明天的日程和资料",
    events: [
      { time: "09:30", title: "每周团队例会", file: "会议记录", kind: "doc" },
      { time: "13:00", title: "客户评审", file: "提案演示", kind: "slides" },
      { time: "15:30", title: "预算核对", file: "Q4 预算", kind: "sheet" },
    ],
    appsTitle: "我的 Google 连接能用到的",
    limitsTitle: "用不到的",
    limits: [
      "Gmail——我无法阅读或发送你的邮件。",
      "云端硬盘中的其他内容——我只能看到我创建的文件，以及你和我一起打开的文件。已有的文件，请把链接发给我。",
      "需要邮件或整个云端硬盘？那是 Google Workspace Sam 的工作。",
    ],
    needTitle: "需要你提供什么",
    needs: [
      "一次性的 Google 连接——打开我页面上的「Connect Google Workspace」卡片，并在浏览器中批准授权。",
      "在邀请来宾、共享文件、删除内容或修改他人工作等对外操作前，你的许可。",
    ],
    askTitle: "可以这样问",
    asks: ["我明天的日程有什么？", "下周帮我和 Ken 找一个空闲的小时", "为团建做一个报名表单"],
  }),
};
