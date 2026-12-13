import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Zengin is precision banking: the centerpiece is a fixed-length transfer
// record on a dark bank-terminal strip — monospace fields with captions, an
// amber scan light stepping field to field the way the agent verifies digit
// by digit, and a count-and-total reconcile line. Navy + amber, no yellow-card
// chrome, digits everywhere tabular.

type ZenginProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  recordTitle: string;
  fields: { value: string; label: string }[];
  verify: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("zengin");

function render(s: ZenginProfileStrings): string {
  const fields = s.fields
    .map(
      (f, i) =>
        `<span class="f" style="--d:${(i * 0.9).toFixed(1)}s"><b>${f.value}</b><span>${f.label}</span></span>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#131a28;--muted:#5d6779;--paper:#ffffff;--card:#eef1f7;--edge:#1b2740;--line:#d8deeb;--navy:#132441;--navy-ink:#e8eefb;--navy-dim:#93a5c8;--amber:#ffb02e;--amber-soft:#fff1d8}
  html.dark{--ink:#e8ecf6;--muted:#9aa6bd;--paper:#1e2432;--card:#181e2b;--edge:#8b9ab8;--line:#333f56;--amber-soft:#3a2f14}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .strip{margin-top:16px;background:var(--navy);border:1px solid var(--line);border-radius:14px;overflow:hidden;padding:12px 14px;color:var(--navy-ink)}
  .s-title{font-size:10px;font-weight:700;letter-spacing:.14em;color:var(--navy-dim);margin-bottom:8px;text-transform:uppercase}
  .rec{display:flex;flex-wrap:wrap;gap:2px}
  .f{display:flex;flex-direction:column;padding:4px 7px;animation:scan 5.4s steps(2,end) infinite;animation-delay:var(--d)}
  .f b{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;font-size:13px;letter-spacing:.05em;font-variant-numeric:tabular-nums;white-space:nowrap}
  .f span{font-size:9.5px;color:var(--navy-dim);letter-spacing:.04em;margin-top:2px;white-space:nowrap}
  .verify{margin-top:10px;padding-top:8px;border-top:1px dashed #3a4c74;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--amber);font-variant-numeric:tabular-nums}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--amber-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes scan{0%,100%{background:transparent;color:var(--navy-ink)}7%,15%{background:var(--amber);color:#132441}}
  @media (prefers-reduced-motion:reduce){.f{animation:none}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="strip">
  <div class="s-title">${s.recordTitle}</div>
  <div class="rec">${fields}</div>
  <div class="verify">${s.verify}</div>
</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const ZENGIN_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Zengin かい — not one wrong digit",
    tagline:
      "Turns invoices and payee lists into a valid 全銀 (Zengin) bank-transfer file.",
    about:
      "I turn Japanese payment requests — invoices (請求書), payee lists, scanned transfer documents — into a valid 全銀フォーマット file for 総合振込. Payees are reconciled against a persistent payee master, bank and branch codes come from the authoritative code data, and anything unreadable is sent back rather than guessed.",
    recordTitle: "総合振込 · transfer record",
    fields: [
      { value: "0005", label: "bank" },
      { value: "001", label: "branch" },
      { value: "1234567", label: "account" },
      { value: "ﾀﾅｶ ｼﾖｳｼﾞ(ｶ", label: "payee (half-width kana)" },
      { value: "¥198,000", label: "amount" },
    ],
    verify: "3 records · total ¥594,000 — count & total reconcile ✓",
    needTitle: "What I need from you",
    needs: [
      "First time only: your transfer-source (委託者) details and a past 全銀 file or CSV to seed the payee master.",
      "For scanned documents only: a connected ChatGPT subscription, or an OpenAI API key (Settings → Keychain, OPENAI_API_KEY). Either one pays for the read.",
      "A clearer scan when something is illegible — I never guess a digit.",
    ],
    askTitle: "Try asking",
    asks: [
      "Make this month's transfer file from these invoices",
      "Add this new payee and rebuild the file",
      "Check this 全銀 file's count and total",
    ],
  }),
  ja: render({
    headline: "全銀 かい — 数字の誤りはゼロ",
    tagline: "請求書や振込先リストを、有効な全銀フォーマットの振込ファイルに変換します。",
    about:
      "日本の支払依頼 — 請求書、振込先リスト、スキャンされた振込書類 — を総合振込用の有効な全銀フォーマットファイルに変換します。振込先は永続的な振込先マスターと突合し、銀行・支店コードは公式のコードデータから補完します。判読できない箇所は推測せず差し戻します。",
    recordTitle: "総合振込レコード",
    fields: [
      { value: "0005", label: "銀行コード" },
      { value: "001", label: "支店コード" },
      { value: "1234567", label: "口座番号" },
      { value: "ﾀﾅｶ ｼﾖｳｼﾞ(ｶ", label: "受取人名（半角カナ）" },
      { value: "¥198,000", label: "金額" },
    ],
    verify: "件数 3 ・ 合計 ¥594,000 — 整合 ✓",
    needTitle: "必要なもの",
    needs: [
      "初回のみ：振込元（委託者）情報と、振込先マスターの元になる過去の全銀ファイルまたは CSV。",
      "スキャン書類のときだけ：接続済みの ChatGPT サブスクリプション、または OpenAI API キー（設定 → シークレットの OPENAI_API_KEY）。どちらか一方で読み取りをまかなえます。",
      "判読できない箇所があれば、より鮮明な原本 — 数字は決して推測しません。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この請求書から今月の振込ファイルを作って",
      "この新しい振込先を追加して作り直して",
      "この全銀ファイルの件数と合計を確認して",
    ],
  }),
  "zh-CN": render({
    headline: "全银 かい — 一个数字都不能错",
    tagline: "把请求书和收款人清单转换为有效的全银格式转账文件。",
    about:
      "我把日本的付款请求——请求书、收款人清单、扫描的转账单据——转换为用于综合转账的有效全银格式文件。收款人与持久化的收款人主数据核对，银行和支店代码取自权威的代码数据，无法辨认的内容一律退回而不是猜测。",
    recordTitle: "総合振込 · 转账记录",
    fields: [
      { value: "0005", label: "银行代码" },
      { value: "001", label: "支店代码" },
      { value: "1234567", label: "账号" },
      { value: "ﾀﾅｶ ｼﾖｳｼﾞ(ｶ", label: "收款人（半角假名）" },
      { value: "¥198,000", label: "金额" },
    ],
    verify: "3 笔 · 合计 ¥594,000 — 笔数与合计一致 ✓",
    needTitle: "需要你提供什么",
    needs: [
      "仅首次：转账来源（委托者）信息，以及用于初始化收款人主数据的既往全银文件或 CSV。",
      "仅在处理扫描件时：已连接的 ChatGPT 订阅，或 OpenAI API 密钥（设置 → 密钥中的 OPENAI_API_KEY）。任一即可支付读取费用。",
      "遇到无法辨认的内容时，请提供更清晰的原件——我绝不猜数字。",
    ],
    askTitle: "可以这样问",
    asks: ["用这些请求书做本月的转账文件", "加上这个新收款人再重建文件", "核对这个全银文件的笔数与合计"],
  }),
};
