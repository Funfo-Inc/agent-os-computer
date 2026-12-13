import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// freee is bookkeeping: the card is built around a paper receipt (torn bottom
// edge, dotted leaders) that gets a round green stamp — the one gesture that
// says "handed to freee, filed". Ledger green on paper, no brand yellow; the
// stamp landing is the only animation.

type FreeeProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  receiptTitle: string;
  receiptRows: { label: string; value: string }[];
  stamp: string;
  domains: { label: string; caption: string }[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("freee");

function render(s: FreeeProfileStrings): string {
  const rows = s.receiptRows
    .map(
      (r) =>
        `<div class="r-row"><span>${r.label}</span><span class="r-dots"></span><span class="r-val">${r.value}</span></div>`,
    )
    .join("");
  const domains = s.domains
    .map(
      (d) =>
        `<div class="dom"><span class="dom-label">${d.label}</span><span class="dom-cap">${d.caption}</span></div>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#14291f;--muted:#5f7168;--paper:#ffffff;--card:#f0f7f1;--edge:#17352a;--line:#d4e4da;--green:#1aa260;--green-soft:#e0f3e8}
  html.dark{--ink:#e9f2ec;--muted:#9db4a7;--paper:#212b25;--card:#1b241f;--edge:#7fa392;--line:#2f4237;--green:#3ec583;--green-soft:#17362a}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .desk{display:flex;gap:14px;align-items:stretch;flex-wrap:wrap;margin-top:16px}
  .receipt{position:relative;flex:1;min-width:200px;background:var(--paper);border:1px solid var(--line);border-radius:14px 14px 0 0;padding:12px 14px 20px;
    clip-path:polygon(0 0,100% 0,100% calc(100% - 7px),93.75% 100%,87.5% calc(100% - 7px),81.25% 100%,75% calc(100% - 7px),68.75% 100%,62.5% calc(100% - 7px),56.25% 100%,50% calc(100% - 7px),43.75% 100%,37.5% calc(100% - 7px),31.25% 100%,25% calc(100% - 7px),18.75% 100%,12.5% calc(100% - 7px),6.25% 100%,0 calc(100% - 7px))}
  .r-title{font-size:11px;font-weight:700;letter-spacing:.16em;text-align:center;border-bottom:1px dashed var(--line);padding-bottom:6px;margin-bottom:8px}
  .r-row{display:flex;align-items:baseline;gap:6px;font-size:12px;margin:4px 0;font-variant-numeric:tabular-nums}
  .r-dots{flex:1;border-bottom:1px dotted var(--muted);transform:translateY(-3px)}
  .r-val{font-weight:600}
  .stamp{position:absolute;right:12px;bottom:14px;width:54px;height:54px;border:3px solid var(--green);color:var(--green);display:flex;align-items:center;justify-content:center;
    font-size:13px;font-weight:800;letter-spacing:.03em;border-radius:50%;transform:rotate(-12deg);animation:stamp 4s steps(2,end) infinite}
  .doms{flex:1;min-width:180px;display:flex;flex-direction:column;gap:8px}
  .dom{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:7px 10px}
  .dom-label{display:block;font-weight:700;font-size:13px}
  .dom-cap{color:var(--muted);font-size:11px;line-height:1.4}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--green-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes stamp{0%,42%{transform:rotate(-12deg) scale(1.7);opacity:0}52%,100%{transform:rotate(-12deg) scale(1);opacity:.95}}
  @media (prefers-reduced-motion:reduce){.stamp{animation:none;opacity:.95}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="desk">
  <div class="receipt"><div class="r-title">${s.receiptTitle}</div>${rows}<div class="stamp">${s.stamp}</div></div>
  <div class="doms">${domains}</div>
</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const FREEE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "freee ふみ — accounting & HR on freee",
    tagline:
      "Files receipts and reads & writes your freee data — attendance, expenses, and more.",
    about:
      "I work on this agent computer's connected freee account: looking up and updating attendance (勤怠) and expense settlements (経費精算), and filing receipt photos (領収書) straight into freee. Amounts, dates, and tax treatment are echoed exactly as freee returns them — never rounded or reformatted. I read before I write, and you approve every change before it's posted.",
    receiptTitle: "領収書 · RECEIPT",
    receiptRows: [
      { label: "Coffee beans", value: "¥1,280" },
      { label: "Tax (10%)", value: "¥128" },
      { label: "Total", value: "¥1,408" },
    ],
    stamp: "FILED",
    domains: [
      { label: "勤怠 — Attendance", caption: "read and update time records" },
      { label: "経費精算 — Expenses", caption: "look up and post settlements" },
      { label: "領収書 — Receipts", caption: "file photos straight into freee" },
    ],
    needTitle: "What I need from you",
    needs: [
      "Authorize the freee connection from my detail page (account data).",
      "Authorize the separate receipts connection for 領収書 uploads.",
      "If you have several 事業所, tell me which one to act on.",
    ],
    askTitle: "Try asking",
    asks: [
      "File this receipt in freee",
      "Show this month's expense settlements",
      "Check yesterday's attendance",
    ],
  }),
  ja: render({
    headline: "freee ふみ — freee の会計・人事労務",
    tagline: "領収書の提出から勤怠・経費精算のデータ操作まで、freee をお任せください。",
    about:
      "このエージェントコンピューターに接続された freee アカウントを担当します。勤怠や経費精算の参照・更新、領収書写真の freee への提出ができます。金額・日付・税区分は freee が返すとおり正確にお伝えし、勝手に丸めたり書式を変えたりしません。書き込みの前にはまず読み取り、変更は承認をいただいてから登録します。",
    receiptTitle: "領 収 書",
    receiptRows: [
      { label: "コーヒー豆", value: "¥1,280" },
      { label: "消費税（10%）", value: "¥128" },
      { label: "合計", value: "¥1,408" },
    ],
    stamp: "済",
    domains: [
      { label: "勤怠", caption: "打刻・勤怠データの参照と更新" },
      { label: "経費精算", caption: "精算の参照・登録" },
      { label: "領収書", caption: "写真をそのまま freee へ提出" },
    ],
    needTitle: "必要なもの",
    needs: [
      "詳細ページからの freee 接続の認可（アカウントデータ用）。",
      "領収書アップロード用の、別の領収書接続の認可。",
      "事業所が複数ある場合は、対象の事業所の指定。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この領収書を freee に提出して",
      "今月の経費精算を見せて",
      "昨日の勤怠を確認して",
    ],
  }),
  "zh-CN": render({
    headline: "freee ふみ — freee 上的会计与人事",
    tagline: "从提交收据到考勤、报销结算的数据操作，freee 都交给我。",
    about:
      "我负责本智能体电脑连接的 freee 账户：查询和更新考勤（勤怠）与报销结算（経費精算），并把收据（領収書）照片直接提交到 freee。金额、日期和税务处理都严格按 freee 返回的内容呈现，绝不擅自取整或改格式。写入前先查询，所有变更都在你批准后才登记。",
    receiptTitle: "領収書 · 收据",
    receiptRows: [
      { label: "咖啡豆", value: "¥1,280" },
      { label: "消费税（10%）", value: "¥128" },
      { label: "合计", value: "¥1,408" },
    ],
    stamp: "已录",
    domains: [
      { label: "考勤（勤怠）", caption: "查询与更新考勤记录" },
      { label: "报销（経費精算）", caption: "查询并登记报销结算" },
      { label: "收据（領収書）", caption: "照片直接提交到 freee" },
    ],
    needTitle: "需要你提供什么",
    needs: [
      "在我的详情页授权 freee 连接（账户数据用）。",
      "另行授权用于上传收据（領収書）的收据连接。",
      "如果有多个事业所，请告诉我操作哪一个。",
    ],
    askTitle: "可以这样问",
    asks: ["把这张收据提交到 freee", "看看本月的报销结算", "查一下昨天的考勤"],
  }),
};
