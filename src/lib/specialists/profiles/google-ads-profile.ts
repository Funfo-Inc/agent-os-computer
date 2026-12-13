import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS a performance report being assembled: an account chip and a date
// range at the top, three stat tiles that settle into place, and a week of
// spend bars that grow in one after another with the conversion line drawn
// across them — the way a dashboard fills once the query lands. The last bar
// is hatched and labelled "today", because the one caveat this agent repeats
// is that today's figures lag. Palette is Google green (the template's pinned
// hue) over cool paper, with the conversion line in Google blue so it reads
// against the bars; no other specialist card pairs those two.
//
// The figures on the tiles are furniture, verbatim in every locale like the
// size stamp on the image card; only the labels and prose translate.

type GoogleAdsProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  reportTitle: string;
  accountChip: string;
  rangeChip: string;
  statLabels: [string, string, string];
  todayLabel: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("google-ads");

/** The three tile values — the tool's own units, same in every locale. */
const STATS: [string, string, string] = ["128,400", "3,912", "86"];

/** Seven days of spend, as bar heights in percent; the last one is today. */
const BARS = [46, 58, 52, 71, 64, 83, 38];

function render(s: GoogleAdsProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  const tiles = s.statLabels
    .map(
      (label, i) =>
        `<div class="tile" style="--n:${i}"><span class="tl">${label}</span><span class="tv">${STATS[i]}</span></div>`,
    )
    .join("");
  const bars = BARS.map(
    (h, i) =>
      `<div class="col"><div class="bar${i === BARS.length - 1 ? " today" : ""}" style="--h:${h}%;--n:${i}"></div></div>`,
  ).join("");
  return `<style>
  :root{--ink:#1b2620;--muted:#62706a;--paper:#f8fbf8;--card:#edf4ee;--line:#d6e3d9;--accent:#1e8e3e;--accent-soft:#dff3e4;--accent-deep:#176b30;--bar:#34a853;--bar-today:#9fd7ae;--conv:#3b78e7}
  html.dark{--ink:#e6efe8;--muted:#97a89c;--paper:#121a14;--card:#1a241d;--line:#2b3a2f;--accent:#5ccf8f;--accent-soft:#17361f;--accent-deep:#9fe3b8;--bar:#3fbf62;--bar-today:#2f5c3c;--conv:#8ab4f8}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .report{background:var(--paper);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .head{display:flex;gap:8px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);font-size:12px}
  .chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;background:var(--accent-soft);color:var(--accent-deep);font-weight:700}
  .chip i{width:7px;height:7px;border-radius:50%;background:var(--accent);display:inline-block}
  .range{margin-left:auto;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
  .tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:12px 14px 4px}
  .tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:2px;opacity:0;transform:translateY(4px);animation:settle 9s ease-out infinite;animation-delay:calc(var(--n)*.35s)}
  .tl{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;font-weight:700}
  .tv{font-size:17px;font-weight:800;letter-spacing:-0.01em;font-variant-numeric:tabular-nums}
  .chart{position:relative;display:grid;grid-template-columns:repeat(7,1fr);gap:6px;height:96px;margin:10px 14px 0;padding-bottom:1px;border-bottom:1px solid var(--line)}
  .col{display:flex;align-items:flex-end}
  .bar{width:100%;height:var(--h);border-radius:4px 4px 0 0;background:var(--bar);transform-origin:bottom;transform:scaleY(.04);animation:grow 9s ease-out infinite;animation-delay:calc(.9s + var(--n)*.28s)}
  .bar.today{background:repeating-linear-gradient(135deg,var(--bar-today) 0 4px,transparent 4px 8px);border:1px dashed var(--bar-today);border-bottom:0}
  .conv{position:absolute;left:0;right:0;top:30%;height:0;border-top:2px solid var(--conv);opacity:0;animation:draw 9s ease-out infinite}
  .conv::after{content:"";position:absolute;right:-1px;top:-4px;width:6px;height:6px;border-radius:50%;background:var(--conv)}
  .legend{display:flex;gap:14px;align-items:center;padding:8px 14px 12px;font-size:11px;color:var(--muted)}
  .legend b{display:inline-block;width:10px;height:10px;border-radius:2px;vertical-align:-1px;margin-right:5px}
  .legend .k1 b{background:var(--bar)}
  .legend .k2 b{background:repeating-linear-gradient(135deg,var(--bar-today) 0 2px,transparent 2px 4px);border:1px dashed var(--bar-today)}
  .legend .k3 b{background:var(--conv);height:2px;margin-top:4px;vertical-align:2px}
  .foot{padding:0 14px 12px;font-size:11px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  @keyframes settle{0%,4%{opacity:0;transform:translateY(4px)}14%,100%{opacity:1;transform:translateY(0)}}
  @keyframes grow{0%,8%{transform:scaleY(.04)}34%,100%{transform:scaleY(1)}}
  @keyframes draw{0%,36%{opacity:0;clip-path:inset(0 100% 0 0)}50%,100%{opacity:1;clip-path:inset(0 0 0 0)}}
  @media (prefers-reduced-motion:reduce){.tile,.bar,.conv{animation:none;opacity:1;transform:none;clip-path:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.reportTitle}</h2>
<div class="report"><div class="head"><span class="chip"><i></i>${s.accountChip}</span><span class="range">${s.rangeChip}</span></div><div class="tiles">${tiles}</div><div class="chart" aria-hidden="true">${bars}<div class="conv"></div></div><div class="legend"><span class="k1"><b></b>${s.statLabels[0]}</span><span class="k2"><b></b>${s.todayLabel}</span><span class="k3"><b></b>${s.statLabels[2]}</span></div><div class="foot">${s.footnote}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const GOOGLE_ADS_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Google Ads Max — your ads, explained",
    tagline: "Reporting on the Google Ads accounts you connect, and the changes you confirm.",
    about:
      "Ask me how a campaign is doing and I pull the numbers straight from Google Ads — campaigns, ad groups, keywords, the search terms people actually typed, budgets, who changed what, and Google's own recommendations. I work as the Google account you connect, so I see exactly the accounts it can see, manager accounts included. I turn micros into money, name the account and date range behind every figure, and finish with the one or two changes worth making. Say yes and I make them: pausing, budgets, manual bids, keywords and Google's recommendations. I show you each change as before → after first, and I never create campaigns, remove anything or raise a budget more than 50% at once.",
    reportTitle: "What a report looks like",
    accountChip: "Spring campaigns · JPY",
    rangeChip: "LAST_7_DAYS",
    statLabels: ["Spend", "Clicks", "Conv."],
    todayLabel: "Today (lags)",
    footnote: "metrics.cost_micros ÷ 1,000,000 · changes only after your yes",
    needTitle: "What I need from you",
    needs: [
      "The agent computer's own Google Cloud project, set up once by an owner or admin — my Google Ads card walks through it. Google Ads API access belongs to that project, and Google asks each advertiser to use their own.",
      "A Google account with access to the Google Ads account — connected once from the Connect Google Ads card on my page (an agent computer owner/admin or my owner does this).",
      "Which account and period you mean when there are several — I'll list what the connected account can reach and ask.",
      "What a conversion means for you, if it isn't what Google Ads tracks — I report Google's numbers and say so.",
    ],
    askTitle: "Try asking",
    asks: [
      "How did our campaigns do last week compared to the week before?",
      "Which search terms spent money without converting in the last 30 days?",
      "Add the search terms that spent money without converting as negative keywords.",
    ],
  }),
  ja: render({
    headline: "Google 広告 Max — 広告の数字を、読める形に",
    tagline: "接続した Google 広告アカウントをレポートし、確認した変更を行います。",
    about:
      "キャンペーンの調子を聞いてください。数字は Google 広告から直接取得します — キャンペーン、広告グループ、キーワード、実際に検索された語句、予算、誰が何を変更したか、そして Google 自身の最適化案まで。接続された Google アカウントとして動くので、そのアカウントが見られるアカウントをそのまま見ることができます（MCC アカウントも含めて）。マイクロ単位を金額に直し、すべての数字にアカウントと期間を添え、最後に取り組む価値のある変更を 1〜2 点にまとめます。同意いただければ、一時停止、予算、手動入札、キーワード、Google の最適化案の変更は私が行います。各変更はまず「変更前 → 変更後」でお見せし、キャンペーンの作成や削除、一度に 50% を超える予算の引き上げは行いません。",
    reportTitle: "レポートのかたち",
    accountChip: "春キャンペーン · JPY",
    rangeChip: "LAST_7_DAYS",
    statLabels: ["費用", "クリック", "CV"],
    todayLabel: "今日（遅延あり）",
    footnote: "metrics.cost_micros ÷ 1,000,000 · 変更は同意の後だけ",
    needTitle: "必要なもの",
    needs: [
      "エージェントコンピューター自身の Google Cloud プロジェクト — オーナーまたは管理者が一度設定します。手順は私の Google 広告カードに表示されます。Google Ads API のアクセス権はそのプロジェクトに紐づき、Google は広告主ごとに自身のプロジェクトを使うよう求めています。",
      "Google 広告アカウントにアクセスできる Google アカウント — 私のページの「Connect Google Ads」カードから一度接続します（エージェントコンピューターのオーナー／管理者、または私のオーナーが行います）。",
      "アカウントや期間が複数あるときは、どれを指すか — 接続アカウントが到達できる一覧を出して確認します。",
      "Google 広告が計測するものと違う場合の「コンバージョン」の定義 — 私は Google の数字を報告し、その旨を明記します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "先週のキャンペーンの成果を、その前の週と比べて教えて",
      "過去 30 日で費用がかかったのにコンバージョンしなかった検索語句は？",
      "コンバージョンせずに費用だけかかった検索語句を、除外キーワードに追加して",
    ],
  }),
  "zh-CN": render({
    headline: "Google Ads Max — 让广告数据说清楚",
    tagline: "汇报你连接的 Google Ads 账号，并执行你确认的更改。",
    about:
      "问我某个广告系列表现如何，我会直接从 Google Ads 拉取数据——广告系列、广告组、关键字、用户实际输入的搜索字词、预算、谁改了什么，以及 Google 自己的优化建议。我以你连接的 Google 账号身份工作，所以它能看到哪些账号（包括经理账号），我就能看到哪些。我把微单位换算成金额，为每个数字注明账号和日期范围，最后给出一两条值得做的调整。你同意后，暂停、预算、手动出价、关键字和 Google 优化建议的调整由我来做。每项更改我都会先以“更改前 → 更改后”展示给你，并且不会创建广告系列、删除任何内容，也不会一次把预算上调超过 50%。",
    reportTitle: "一份报告长什么样",
    accountChip: "春季广告系列 · JPY",
    rangeChip: "LAST_7_DAYS",
    statLabels: ["花费", "点击", "转化"],
    todayLabel: "今天（有延迟）",
    footnote: "metrics.cost_micros ÷ 1,000,000 · 经你同意才更改",
    needTitle: "需要你提供什么",
    needs: [
      "智能体电脑自己的 Google Cloud 项目——由所有者或管理员设置一次，我的 Google Ads 卡片会一步步引导。Google Ads API 的访问权限归属于该项目，Google 要求每个广告主使用自己的项目。",
      "一个有权访问该 Google Ads 账号的 Google 账号——在我页面上的「Connect Google Ads」卡片连接一次即可（由智能体电脑所有者／管理员或我的所有者操作）。",
      "有多个账号或时间段时，你指的是哪一个——我会列出已连接账号能访问的范围并询问。",
      "如果「转化」对你的含义与 Google Ads 所跟踪的不同，请告诉我——我汇报的是 Google 的数字，并会注明这一点。",
    ],
    askTitle: "可以这样问",
    asks: [
      "我们的广告系列上周表现如何？和前一周比呢？",
      "过去 30 天里哪些搜索字词花了钱却没有转化？",
      "把花了钱却没有转化的搜索字词添加为否定关键字。",
    ],
  }),
};
