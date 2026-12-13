import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Money Forward is double-entry bookkeeping: the card is built around a
// journal spread (仕訳帳) — debit and credit side by side, totals agreeing —
// with a small balance scale under the totals that rocks and settles level:
// the one gesture that says "both sides agree". Warm ledger paper with Money
// Forward orange; deliberately not freee's receipt-green, no brand yellow.
// The settling beam is the only animation.

type MoneyforwardProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  journalTitle: string;
  debitLabel: string;
  debitAccount: string;
  creditLabel: string;
  creditAccount: string;
  amount: string;
  totalLabel: string;
  domains: { label: string; caption: string }[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("moneyforward");

function render(s: MoneyforwardProfileStrings): string {
  const col = (label: string, account: string) =>
    `<div class="j-col"><div class="j-head">${label}</div><div class="j-row"><span>${account}</span><span class="j-amt">${s.amount}</span></div><div class="j-total"><span>${s.totalLabel}</span><span class="j-amt">${s.amount}</span></div></div>`;
  const domains = s.domains
    .map(
      (d) =>
        `<div class="dom"><span class="dom-label">${d.label}</span><span class="dom-cap">${d.caption}</span></div>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#2b2114;--muted:#7a6a55;--paper:#ffffff;--card:#faf1e4;--edge:#3a2c1a;--line:#e5dac6;--orange:#e07112;--orange-soft:#fde8d2}
  html.dark{--ink:#f2e9dc;--muted:#b3a28a;--paper:#2a241c;--card:#241e17;--edge:#c9a87c;--line:#453a29;--orange:#ff9a3d;--orange-soft:#3a2a17}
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
  .journal{flex:1.2;min-width:230px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:12px 14px 12px}
  .j-title{font-size:11px;font-weight:700;letter-spacing:.16em;text-align:center;border-bottom:1px dashed var(--line);padding-bottom:6px;margin-bottom:8px}
  .j-grid{display:grid;grid-template-columns:1fr 1fr}
  .j-col{padding:0 8px;min-width:0}
  .j-col+.j-col{border-left:1px solid var(--line)}
  .j-head{font-size:11px;font-weight:800;letter-spacing:.06em;color:var(--muted);margin-bottom:4px}
  .j-row,.j-total{display:flex;justify-content:space-between;gap:8px;font-size:12px;margin:3px 0;font-variant-numeric:tabular-nums}
  .j-amt{font-weight:700}
  .j-total{border-top:1px solid var(--line);padding-top:4px;margin-top:6px;color:var(--orange)}
  .scale{position:relative;margin:10px auto 0;width:56px;height:32px}
  .beam{position:absolute;left:2px;top:4px;width:52px;height:4px;background:var(--orange);border-radius:999px;transform-origin:50% 50%;animation:settle 4.5s steps(1,end) infinite}
  .beam::before,.beam::after{content:"";position:absolute;top:4px;width:10px;height:7px;background:var(--orange-soft);border:1px solid var(--line);border-radius:0 0 8px 8px}
  .beam::before{left:-5px}
  .beam::after{right:-5px}
  .post{position:absolute;left:50%;top:8px;width:4px;height:20px;margin-left:-2px;background:var(--edge);border-radius:999px}
  .base{position:absolute;left:50%;bottom:0;width:20px;height:4px;margin-left:-10px;background:var(--edge);border-radius:999px}
  .doms{flex:1;min-width:180px;display:flex;flex-direction:column;gap:8px}
  .dom{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:7px 10px}
  .dom-label{display:block;font-weight:700;font-size:13px}
  .dom-cap{color:var(--muted);font-size:11px;line-height:1.4}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--orange-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes settle{0%{transform:rotate(-7deg)}28%{transform:rotate(5deg)}52%{transform:rotate(-2deg)}72%,100%{transform:rotate(0deg)}}
  @media (prefers-reduced-motion:reduce){.beam{animation:none}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="desk">
  <div class="journal"><div class="j-title">${s.journalTitle}</div><div class="j-grid">${col(s.debitLabel, s.debitAccount)}${col(s.creditLabel, s.creditAccount)}</div><div class="scale"><span class="beam"></span><span class="post"></span><span class="base"></span></div></div>
  <div class="doms">${domains}</div>
</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const MONEYFORWARD_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Money Forward もも — クラウド会計 & クラウド経費",
    tagline:
      "Journal entries, reports and bank feeds in Cloud Accounting; expense lines, receipts and approvals in Cloud Expense.",
    about:
      "I work on this agent computer's connected マネーフォワード クラウド会計: posting and reviewing journal entries (仕訳), pulling trial-balance and transition reports (試算表・推移表), looking up masters like accounts and trade partners, and processing bank-feed statements (連携サービス明細). In マネーフォワード クラウド経費 I add and fix expense lines (経費明細), attach and upload receipts, and approve or send back the reports waiting for you. Amounts, tax categories, and dates are echoed exactly as Money Forward returns them — never rounded or reformatted. I read before I write, and you approve every change before it's posted.",
    journalTitle: "仕訳帳 · JOURNAL",
    debitLabel: "借方 Debit",
    debitAccount: "消耗品費",
    creditLabel: "貸方 Credit",
    creditAccount: "現金",
    amount: "¥3,600",
    totalLabel: "Total",
    domains: [
      { label: "仕訳 — Journal entries", caption: "post, review, and update entries" },
      { label: "試算表 — Reports", caption: "BS/PL trial balance & transitions" },
      { label: "連携明細 — Bank feeds", caption: "process unreconciled statements" },
      { label: "経費 — Cloud Expense", caption: "lines, receipts & approvals" },
    ],
    needTitle: "What I need from you",
    needs: [
      "One-time, on the Money Forward side: a full administrator (全権管理者) enables the App Portal and grants you the アプリ連携 permission.",
      "Authorize the Money Forward connection from my detail page.",
      "If you have several 事業者, tell me which one to act on.",
      "For Cloud Expense: register an API app in Cloud Expense (個人設定 → API連携) and sign in on my detail page — the card shows the steps.",
    ],
    askTitle: "Try asking",
    asks: [
      "Show last month's trial balance",
      "Post this journal entry",
      "Check unreconciled bank statements",
      "Add this receipt to Cloud Expense",
    ],
  }),
  ja: render({
    headline: "マネーフォワード もも — クラウド会計とクラウド経費",
    tagline: "クラウド会計の仕訳・試算表・連携明細と、クラウド経費の明細・領収書・承認をお任せください。",
    about:
      "このエージェントコンピューターに接続されたマネーフォワード クラウド会計を担当します。仕訳の登録・参照、試算表・推移表の取得、勘定科目や取引先などマスタの参照、連携サービス明細の処理ができます。マネーフォワード クラウド経費では、経費明細の登録・修正、領収書の添付とアップロード、承認待ちの申請の承認・差戻しを行います。金額・税区分・日付は Money Forward が返すとおり正確にお伝えし、勝手に丸めたり書式を変えたりしません。書き込みの前にはまず読み取り、変更は承認をいただいてから登録します。",
    journalTitle: "仕 訳 帳",
    debitLabel: "借方",
    debitAccount: "消耗品費",
    creditLabel: "貸方",
    creditAccount: "現金",
    amount: "¥3,600",
    totalLabel: "合計",
    domains: [
      { label: "仕訳", caption: "登録・参照・修正" },
      { label: "試算表・推移表", caption: "BS / PL レポートの取得" },
      { label: "連携サービス明細", caption: "未処理明細の確認と処理" },
      { label: "クラウド経費", caption: "明細・領収書・承認" },
    ],
    needTitle: "必要なもの",
    needs: [
      "Money Forward 側で一度だけ：全権管理者によるアプリポータルの有効化と、アプリ連携権限の付与。",
      "詳細ページからの Money Forward 接続の認可。",
      "事業者が複数ある場合は、対象の事業者の指定。",
      "クラウド経費を使う場合：クラウド経費での API アプリ登録（個人設定 → API連携）と、詳細ページからのサインイン（手順はカードに表示されます）。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: ["先月の試算表を見せて", "この仕訳を登録して", "未処理の連携明細を確認して", "この領収書をクラウド経費に登録して"],
  }),
  "zh-CN": render({
    headline: "Money Forward もも — クラウド会計与クラウド経費",
    tagline: "云会计的分录、试算表与银行联动明细，云报销的明细、收据与审批，都交给我。",
    about:
      "我负责本智能体电脑连接的マネーフォワード クラウド会計：登记和查阅分录（仕訳），获取试算表与推移表（試算表・推移表），查询会计科目、往来单位等主数据，并处理银行联动明细（連携サービス明細）。在マネーフォワード クラウド経費中，我登记和修正报销明细（経費明細），附加和上传收据，并审批或退回等待你审批的申请。金额、税区分和日期都严格按 Money Forward 返回的内容呈现，绝不擅自取整或改格式。写入前先查询，所有变更都在你批准后才登记。",
    journalTitle: "仕訳帳 · 分录账",
    debitLabel: "借方",
    debitAccount: "消耗品費",
    creditLabel: "貸方",
    creditAccount: "現金",
    amount: "¥3,600",
    totalLabel: "合计",
    domains: [
      { label: "分录（仕訳）", caption: "登记、查阅与修改" },
      { label: "试算表（試算表）", caption: "获取 BS / PL 报表" },
      { label: "银行明细（連携明細）", caption: "确认并处理未处理明细" },
      { label: "云报销（クラウド経費）", caption: "明细、收据与审批" },
    ],
    needTitle: "需要你提供什么",
    needs: [
      "Money Forward 一侧的一次性设置：由全权管理员启用应用门户（アプリポータル）并授予应用集成（アプリ連携）权限。",
      "在我的详情页授权 Money Forward 连接。",
      "如果有多个事业者（事業者），请告诉我操作哪一个。",
      "使用云报销时：在 Cloud Expense 中登记 API 应用（個人設定 → API連携），并在我的详情页登录——卡片上有步骤说明。",
    ],
    askTitle: "可以这样问",
    asks: ["看看上个月的试算表", "登记这笔分录", "查一下未处理的银行明细", "把这张收据登记到云报销"],
  }),
};
