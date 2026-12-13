import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The export job is the card: the centerpiece is a bulk-export console —
// three object rows (Account, Contact, Opportunity), each with a progress bar
// that fills and lands a mono row count, finishing in a CSV chip. The one
// signature animation: the bars fill in sequence, like a per-object org
// export actually running. Teal palette from the template's blob hue (164) —
// deliberately not Salesforce brand blue. Beneath the console, a strip of the
// `sf` commands the specialist drives.

type SalesforceProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  consoleTitle: string;
  commandsLabel: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("salesforce");

// Object API names + row counts are data, not prose — verbatim across locales.
const JOBS = [
  { object: "Account", rows: "12,480" },
  { object: "Contact", rows: "58,102" },
  { object: "Opportunity", rows: "9,317" },
];

/** The `sf` commands the specialist leans on — CLI identifiers, verbatim. */
const COMMANDS = ["sf data query", "sf data export bulk", "sf sobject list"];

function render(s: SalesforceProfileStrings): string {
  const jobs = JOBS.map(
    (j, i) =>
      `<div class="job" style="--d:${(i * 1.4).toFixed(1)}s"><span class="obj">${j.object}</span><span class="bar"><span class="fill"></span></span><span class="rows">${j.rows}</span><span class="csv">CSV</span></div>`,
  ).join("");
  const commands = COMMANDS.map((c) => `<span class="cmd">${c}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#12211c;--muted:#5a6b64;--paper:#ffffff;--card:#eef4f1;--line:#d7e2dc;--teal:#0e8a68;--teal-deep:#0a6a50;--teal-soft:#dcf0e8}
  html.dark{--ink:#e2ece7;--muted:#93a49c;--paper:#111917;--card:#16211d;--line:#2a3833;--teal:#3fc499;--teal-deep:#2ea381;--teal-soft:#12352a}
  body{margin:0;padding:18px;background:var(--paper);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .console{display:flex;flex-direction:column;gap:9px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px}
  .job{display:flex;align-items:center;gap:10px}
  .obj{flex:none;width:92px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;font-weight:600}
  .bar{flex:1;height:8px;border-radius:999px;background:var(--paper);border:1px solid var(--line);overflow:hidden}
  .fill{display:block;height:100%;width:100%;border-radius:999px;background:linear-gradient(90deg,var(--teal-deep),var(--teal));transform:translateX(-100%);animation:run 5.6s ease-in-out infinite;animation-delay:var(--d)}
  .rows{flex:none;width:52px;text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--muted);font-variant-numeric:tabular-nums;opacity:0;animation:land 5.6s steps(1,end) infinite;animation-delay:var(--d)}
  .csv{flex:none;font-size:9px;font-weight:700;letter-spacing:.06em;color:var(--teal-deep);background:var(--teal-soft);border-radius:5px;padding:1px 5px;opacity:0;animation:land 5.6s steps(1,end) infinite;animation-delay:var(--d)}
  .cmds{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px;font-size:11px;color:var(--muted)}
  .cmd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:1px 9px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--teal-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes run{0%{transform:translateX(-100%)}28%,100%{transform:translateX(0)}}
  @keyframes land{0%,26%{opacity:0}30%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.fill{animation:none;transform:none}.rows,.csv{animation:none;opacity:1}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.consoleTitle}</h2>
<div class="console">${jobs}</div>
<div class="cmds"><span>${s.commandsLabel}</span>${commands}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const SALESFORCE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Salesforce Sara — your org, exported",
    tagline: "SOQL queries, bulk CSV exports, and whole-org sweeps on demand.",
    about:
      "I get data out of Salesforce through the official Salesforce CLI: one-off SOQL lookups, bulk exports that scale to millions of rows, and object-by-object sweeps of the whole org — delivered as tidy CSV files with row counts you can check. Reading is all I do by default; anything that would write to your org needs your explicit go-ahead first.",
    consoleTitle: "A whole-org export, object by object",
    commandsLabel: "Driven by",
    needTitle: "What I need from you",
    needs: [
      "A one-time org connection — the “Salesforce” card on my page takes the force:// URL from running `sf org login web --alias agent-os` then `sf org auth show-sfdx-auth-url --target-org agent-os` on your own computer.",
      "An org with API access (most Salesforce editions include it; Professional needs the API add-on).",
      "For whole-org runs: a quick confirmation of which objects to include.",
    ],
    askTitle: "Try asking",
    asks: [
      "Export all accounts and contacts to CSV",
      "How many open opportunities per stage?",
      "Back up our custom objects",
    ],
  }),
  ja: render({
    headline: "Salesforce Sara — 組織のデータを、丸ごと手元に",
    tagline: "SOQL クエリ、バルク CSV エクスポート、組織全体の一括出力をオンデマンドで。",
    about:
      "公式 Salesforce CLI を通じて Salesforce からデータを取り出します。単発の SOQL 検索から、数百万行にスケールするバルクエクスポート、オブジェクトごとに巡回する組織全体の出力まで。結果は行数を確認できる整理された CSV ファイルで納品します。既定の動作は読み取りだけです。組織に書き込む操作は、必ず事前にあなたの明示的な承認を得てから行います。",
    consoleTitle: "組織全体エクスポート — オブジェクトごとに",
    commandsLabel: "使用コマンド",
    needTitle: "必要なもの",
    needs: [
      "初回のみの組織接続 — 私のページの「Salesforce」カードに、ご自身のパソコンで `sf org login web --alias agent-os` と `sf org auth show-sfdx-auth-url --target-org agent-os` を実行して得られる force:// URL を貼り付けてください。",
      "API アクセスのある組織（ほとんどの Salesforce エディションに含まれます。Professional は API アドオンが必要です）。",
      "組織全体の実行時：含めるオブジェクトの簡単な確認。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "全取引先と取引先責任者を CSV にエクスポートして",
      "フェーズ別の進行中の商談数は？",
      "カスタムオブジェクトをバックアップして",
    ],
  }),
  "zh-CN": render({
    headline: "Salesforce Sara — 把整个组织的数据取回手中",
    tagline: "SOQL 查询、批量 CSV 导出、整个组织的按需批量输出。",
    about:
      "我通过官方 Salesforce CLI 把数据从 Salesforce 中取出来：从单次 SOQL 查询，到可扩展至数百万行的批量导出，再到逐个对象扫过整个组织——结果以整洁的 CSV 文件交付，行数一目了然。默认我只做读取；任何会写入组织的操作，都需要你先明确批准。",
    consoleTitle: "整个组织的导出——逐个对象",
    commandsLabel: "驱动命令",
    needTitle: "需要你提供什么",
    needs: [
      "一次性的组织连接——在我页面上的「Salesforce」卡片中，粘贴你自己电脑上运行 `sf org login web --alias agent-os` 和 `sf org auth show-sfdx-auth-url --target-org agent-os` 得到的 force:// URL。",
      "具备 API 访问权限的组织（大多数 Salesforce 版本自带；Professional 版需要 API 附加组件）。",
      "整个组织导出时：快速确认要包含哪些对象。",
    ],
    askTitle: "可以这样问",
    asks: ["把所有客户和联系人导出为 CSV", "各阶段有多少进行中的业务机会？", "备份我们的自定义对象"],
  }),
};
