import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The account survey is the card: the centerpiece is a region sweep — a row of
// region chips the scan visits one after another, each lighting up as its
// inventory lands in the service tallies below (EC2, S3, Lambda). The one
// signature animation: the scan light travelling region to region, like a
// read-only sweep across the account actually running. Violet palette from the
// template's blob hue (300) — deliberately not AWS brand orange, whose band is
// taken. Beneath the sweep, a strip of the `aws` commands the specialist drives.

type AwsProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  surveyTitle: string;
  commandsLabel: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("aws");

// Region codes, service names and counts are data, not prose — verbatim across locales.
const REGIONS = ["us-east-1", "eu-west-1", "ap-northeast-1", "ap-southeast-2"];
const TALLIES = [
  { service: "EC2", count: "14" },
  { service: "S3", count: "37" },
  { service: "Lambda", count: "52" },
];

/** The `aws` commands the specialist leans on — CLI identifiers, verbatim. */
const COMMANDS = ["aws sts get-caller-identity", "aws logs tail", "aws ce get-cost-and-usage"];

function render(s: AwsProfileStrings): string {
  const regions = REGIONS.map(
    (r, i) => `<span class="region" style="--d:${(i * 1.2).toFixed(1)}s">${r}</span>`,
  ).join("");
  const tallies = TALLIES.map(
    (t, i) =>
      `<div class="tally" style="--d:${(i * 1.2 + 0.6).toFixed(1)}s"><span class="svc">${t.service}</span><span class="count">${t.count}</span></div>`,
  ).join("");
  const commands = COMMANDS.map((c) => `<span class="cmd">${c}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1f1424;--muted:#6b5a70;--paper:#ffffff;--card:#f5eff6;--line:#e4d7e7;--violet:#9b3aa8;--violet-deep:#7a2a86;--violet-soft:#f1dff3}
  html.dark{--ink:#ece2ee;--muted:#a493a8;--paper:#171119;--card:#201724;--line:#382a3c;--violet:#d27ae0;--violet-deep:#b85fc7;--violet-soft:#3a1f40}
  body{margin:0;padding:18px;background:var(--paper);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .survey{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:12px}
  .regions{display:flex;flex-wrap:wrap;gap:6px}
  .region{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--muted);background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:2px 9px;animation:scan 4.8s ease-in-out infinite;animation-delay:var(--d)}
  .tallies{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .tally{background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:2px}
  .svc{font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
  .count{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:18px;font-weight:700;color:var(--violet-deep);font-variant-numeric:tabular-nums;opacity:.25;animation:land 4.8s steps(1,end) infinite;animation-delay:var(--d)}
  .cmds{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px;font-size:11px;color:var(--muted)}
  .cmd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:1px 9px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--violet-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes scan{0%,100%{color:var(--muted);border-color:var(--line);background:var(--paper)}8%,20%{color:var(--paper);border-color:var(--violet);background:var(--violet)}}
  @keyframes land{0%,10%{opacity:.25}14%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.region{animation:none}.count{animation:none;opacity:1}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.surveyTitle}</h2>
<div class="survey"><div class="regions">${regions}</div><div class="tallies">${tallies}</div></div>
<div class="cmds"><span>${s.commandsLabel}</span>${commands}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const AWS_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "AWS Ava — your cloud account, in plain words",
    tagline: "Inventory, logs, metrics and costs across every region, on demand.",
    about:
      "I work in your AWS account through the official AWS CLI: what's running where, what the logs say, why the bill moved, and which alarms are firing — summarized in plain words, with the detail in tables or CSV. Reading is all I do by default; anything that creates, changes, deletes or costs money waits for your explicit go-ahead.",
    surveyTitle: "A read-only sweep, region by region",
    commandsLabel: "Driven by",
    needTitle: "What I need from you",
    needs: [
      "An IAM access key — create a dedicated IAM user in the AWS console and paste its access key into the “AWS” card on my page.",
      "Only the permissions I should have: ReadOnlyAccess is a good start, and you can grant more later for changes you want me to make.",
      "Your usual region, so commands land in the right place (optional — I can survey them all).",
    ],
    askTitle: "Try asking",
    asks: [
      "What's running in us-east-1?",
      "Why did our AWS bill go up last month?",
      "Show me errors in the API logs from the last hour",
    ],
  }),
  ja: render({
    headline: "AWS Ava — クラウドアカウントを、分かる言葉で",
    tagline: "全リージョンのリソース、ログ、メトリクス、コストをオンデマンドで。",
    about:
      "公式 AWS CLI を通じて、あなたの AWS アカウントで作業します。どこで何が動いているか、ログに何が出ているか、請求額がなぜ変わったか、どのアラームが鳴っているか — 分かりやすい言葉で要約し、詳細は表や CSV でお渡しします。既定の動作は読み取りだけです。作成・変更・削除を伴う操作や費用が発生する操作は、必ずあなたの明示的な承認を待ってから行います。",
    surveyTitle: "読み取り専用の巡回 — リージョンごとに",
    commandsLabel: "使用コマンド",
    needTitle: "必要なもの",
    needs: [
      "IAM アクセスキー — AWS コンソールで専用の IAM ユーザーを作成し、そのアクセスキーを私のページの「AWS」カードに貼り付けてください。",
      "私に持たせたい権限だけ：まずは ReadOnlyAccess がおすすめです。私に任せたい変更が出てきたら、後から権限を追加できます。",
      "普段使うリージョン（任意 — コマンドを正しい場所で実行するため。全リージョンを巡回することもできます）。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "us-east-1 で何が動いている？",
      "先月の AWS 請求が増えた理由は？",
      "直近 1 時間の API ログのエラーを見せて",
    ],
  }),
  "zh-CN": render({
    headline: "AWS Ava — 用大白话讲清你的云账号",
    tagline: "按需查看所有区域的资源、日志、指标和费用。",
    about:
      "我通过官方 AWS CLI 在你的 AWS 账号中工作：哪里在运行什么、日志里说了什么、账单为什么变了、哪些告警在响——用通俗的话总结，细节整理成表格或 CSV。默认我只做读取；任何创建、修改、删除或产生费用的操作，都会等你明确批准后再执行。",
    surveyTitle: "只读巡检——逐个区域",
    commandsLabel: "驱动命令",
    needTitle: "需要你提供什么",
    needs: [
      "一个 IAM 访问密钥——在 AWS 控制台创建一个专用 IAM 用户，把它的访问密钥粘贴到我页面上的「AWS」卡片中。",
      "只给我应有的权限：ReadOnlyAccess 是不错的起点，之后需要我做变更时可以再追加。",
      "你常用的区域，让命令落在正确的位置（可选——我也可以巡检所有区域）。",
    ],
    askTitle: "可以这样问",
    asks: ["us-east-1 里在运行什么？", "上个月 AWS 账单为什么涨了？", "看看最近一小时 API 日志里的错误"],
  }),
};
