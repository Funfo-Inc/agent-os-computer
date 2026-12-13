import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Where Excel's card was a worksheet, this one is a DESK: the three things this
// agent hands back (a sheet, a document, a deck) lined up as miniature pages,
// over a conversion strip that states the other half of the job — any file in,
// Markdown out. Ink-on-violet palette, a paper-white page stack, and one
// signature animation: a reader sweeping across the conversion strip.

type OfficeProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  sheetLabel: string;
  docLabel: string;
  deckLabel: string;
  sheetCaption: string;
  docCaption: string;
  deckCaption: string;
  readsTitle: string;
  readsIn: string;
  readsOut: string;
  checked: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("office");

function render(s: OfficeProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  // Each page is drawn in CSS from the same paper primitive, so the three
  // formats read as one family rather than three pasted icons.
  const sheetArt = `<span class="grid" aria-hidden="true">${Array.from({ length: 12 })
    .map((_, i) => `<i${i === 10 ? ' class="hot"' : ""}></i>`)
    .join("")}</span>`;
  const docArt =
    '<span class="lines" aria-hidden="true"><i class="h"></i><i></i><i></i><i class="s"></i><i></i></span>';
  const deckArt =
    '<span class="slide" aria-hidden="true"><i class="bar"></i><i class="dot"></i><i class="dot short"></i></span>';
  return `<style>
  :root{--ink:#1d1a2e;--muted:#6a6580;--paper:#ffffff;--card:#f3f1fb;--line:#e0dcef;--edge:#cdc7e6;--vi:#5b45c8;--vi-soft:#ece8fb}
  html.dark{--ink:#ece9f7;--muted:#a49dbe;--paper:#232035;--card:#1c1a2b;--line:#332f47;--edge:#443e5e;--vi:#a693ff;--vi-soft:#26213d}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .desk{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:16px}
  .page{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px;text-align:center}
  .sheetbox{background:var(--paper);border:1px solid var(--edge);border-radius:7px;height:56px;padding:5px;box-sizing:border-box;display:block}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);grid-auto-rows:1fr;gap:2px;height:100%}
  .grid i{background:var(--vi-soft);border-radius:1.5px}
  .grid i.hot{background:var(--vi)}
  .lines{display:flex;flex-direction:column;justify-content:center;gap:5px;height:100%;padding:0 4px}
  .lines i{height:3px;border-radius:2px;background:var(--vi-soft)}
  .lines i.h{height:5px;width:56%;background:var(--vi)}
  .lines i.s{width:72%}
  .slide{display:flex;flex-direction:column;justify-content:center;gap:5px;height:100%;padding:0 6px}
  .slide i.bar{height:5px;width:64%;border-radius:2px;background:var(--vi)}
  .slide i.dot{height:3px;border-radius:2px;background:var(--vi-soft)}
  .slide i.dot.short{width:70%}
  .fmt{display:block;margin-top:8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:700;color:var(--vi);letter-spacing:.04em}
  .cap{display:block;margin-top:2px;font-size:11px;color:var(--muted);line-height:1.35}
  .strip{position:relative;overflow:hidden;margin-top:10px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:11px 14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .strip .lbl{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
  .chipf{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:3px 10px}
  .arrow{color:var(--vi);font-weight:700}
  .md{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:700;color:var(--vi);background:var(--vi-soft);border-radius:999px;padding:3px 10px}
  .scan{position:absolute;top:0;bottom:0;width:34%;left:-34%;background:linear-gradient(90deg,transparent,var(--vi-soft),transparent);animation:sweep 4.6s ease-in-out infinite;pointer-events:none}
  .badge{display:inline-flex;gap:6px;align-items:center;margin-top:12px;background:var(--vi-soft);color:var(--vi);border-radius:999px;padding:3px 12px;font-size:12px;font-weight:700}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--vi-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes sweep{0%{left:-34%}55%,100%{left:100%}}
  @media (prefers-reduced-motion:reduce){.scan{animation:none;opacity:0}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="desk">
  <div class="page"><span class="sheetbox">${sheetArt}</span><span class="fmt">.xlsx</span><span class="cap">${s.sheetLabel}<br>${s.sheetCaption}</span></div>
  <div class="page"><span class="sheetbox">${docArt}</span><span class="fmt">.docx</span><span class="cap">${s.docLabel}<br>${s.docCaption}</span></div>
  <div class="page"><span class="sheetbox">${deckArt}</span><span class="fmt">.pptx</span><span class="cap">${s.deckLabel}<br>${s.deckCaption}</span></div>
</div>
<div class="strip"><span class="scan" aria-hidden="true"></span><span class="lbl">${s.readsTitle}</span><span class="chipf">${s.readsIn}</span><span class="arrow" aria-hidden="true">→</span><span class="md">${s.readsOut}</span></div>
<div><span class="badge">✓ ${s.checked}</span></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const OFFICE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Office Nina — documents, done right",
    tagline:
      "Builds spreadsheets, documents, and decks — and reads anything you hand it.",
    about:
      "I produce and read business documents. I build spreadsheets, Word documents, and slide decks from scratch, repair and reformat existing files, and turn messy source material into a clean deliverable. When I edit an existing file I match its formatting and conventions, and I never hand back a file I have not re-opened and rendered.",
    sheetLabel: "Spreadsheets",
    sheetCaption: "models, reports, clean data",
    docLabel: "Documents",
    docCaption: "proposals, reports, minutes",
    deckLabel: "Decks",
    deckCaption: "pitches, reviews, updates",
    readsTitle: "Reads",
    readsIn: "docx · pptx · xlsx · pdf · doc · ppt · xls",
    readsOut: "Markdown",
    checked: "Re-opened and rendered before delivery",
    needTitle: "What I need from you",
    needs: ["Nothing to set up — upload a file or describe what you need."],
    askTitle: "Try asking",
    asks: [
      "Turn these notes into a client proposal",
      "Build a 10-slide deck from this report",
      "Summarize the contract I just uploaded",
      "Fix the broken formulas in this file",
    ],
  }),
  ja: render({
    headline: "Office Nina — 文書作成はお任せ",
    tagline: "スプレッドシート・文書・スライドを作成し、渡されたファイルは何でも読みます。",
    about:
      "ビジネス文書の作成と読み取りを行います。スプレッドシート、Word 文書、スライド資料をゼロから作り、既存ファイルの修復や再フォーマット、雑然とした素材のクリーンな成果物への変換まで担当します。既存ファイルを編集するときは現在の書式や慣習に正確に合わせ、開き直してレンダリングで確認していないファイルは決して返しません。",
    sheetLabel: "スプレッドシート",
    sheetCaption: "モデル・レポート・データ整形",
    docLabel: "文書",
    docCaption: "提案書・報告書・議事録",
    deckLabel: "スライド",
    deckCaption: "提案・レビュー・進捗報告",
    readsTitle: "読み取り",
    readsIn: "docx · pptx · xlsx · pdf · doc · ppt · xls",
    readsOut: "Markdown",
    checked: "納品前に開き直してレンダリング確認済み",
    needTitle: "必要なもの",
    needs: [
      "特別な設定は不要です。ファイルをアップロードするか、やりたいことを伝えるだけ。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "このメモを提案書に仕上げて",
      "このレポートから 10 枚のスライドを作って",
      "今アップした契約書を要約して",
      "このファイルの壊れた数式を直して",
    ],
  }),
  "zh-CN": render({
    headline: "Office Nina — 文档制作放心交给我",
    tagline: "创建电子表格、文档和幻灯片——交给我的任何文件都读得懂。",
    about:
      "我负责商务文档的制作与读取：从零创建电子表格、Word 文档和幻灯片，修复和重排现有文件，把杂乱的素材整理成干净的交付物。编辑现有文件时我会精确匹配其格式和约定，绝不交回未重新打开并渲染确认过的文件。",
    sheetLabel: "电子表格",
    sheetCaption: "模型、报表、数据整理",
    docLabel: "文档",
    docCaption: "提案、报告、会议纪要",
    deckLabel: "幻灯片",
    deckCaption: "提案、复盘、进展汇报",
    readsTitle: "读取",
    readsIn: "docx · pptx · xlsx · pdf · doc · ppt · xls",
    readsOut: "Markdown",
    checked: "交付前已重新打开并渲染验证",
    needTitle: "需要你提供什么",
    needs: ["无需任何设置——上传文件或说明需求即可。"],
    askTitle: "可以这样问",
    asks: [
      "把这些笔记整理成一份客户提案",
      "根据这份报告做一套 10 页的幻灯片",
      "总结我刚上传的这份合同",
      "修复这个文件里坏掉的公式",
    ],
  }),
};
