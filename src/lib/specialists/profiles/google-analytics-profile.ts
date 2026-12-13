import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS the two halves of a site report meeting: on the left the search
// side (Search Console's queries, each with clicks and position, sliding in one
// after another), on the right the visit side (Google Analytics' sessions as a
// week of rising bars), joined by the page both halves name. The last three
// days of the search side are hatched and labelled, because the caveat this
// agent repeats is that Search Console's newest days aren't in yet. Palette is
// Google Analytics amber (the template's pinned hue) over warm paper, with the
// search side in Google blue so the two halves read apart; no other specialist
// card pairs those two.
//
// The queries, figures and the page path are furniture, verbatim in every
// locale like the stats on the Google Ads card; only labels and prose translate.

type GoogleAnalyticsProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  reportTitle: string;
  propertyChip: string;
  rangeChip: string;
  searchTitle: string;
  visitTitle: string;
  queryHead: [string, string, string];
  statLabels: [string, string, string];
  pendingLabel: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("google-analytics");

/** Search Console rows: query, clicks, average position. */
const QUERIES: [string, string, string][] = [
  ["spring menu tokyo", "412", "3.1"],
  ["lunch set near me", "268", "5.4"],
  ["vegan ramen", "137", "8.9"],
];

/** The three Google Analytics tile values. */
const STATS: [string, string, string] = ["18,240", "61%", "932"];

/** Seven days of sessions, as bar heights in percent. */
const BARS = [42, 55, 49, 66, 61, 78, 84];

/** The page both halves name: the join. */
const PAGE = "/menu/spring";

function render(s: GoogleAnalyticsProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  const rows = QUERIES.map(
    ([q, clicks, pos], i) =>
      `<div class="row" style="--n:${i}"><span class="q">${q}</span><span class="num">${clicks}</span><span class="num">${pos}</span></div>`,
  ).join("");
  const tiles = s.statLabels
    .map(
      (label, i) =>
        `<div class="tile" style="--n:${i}"><span class="tl">${label}</span><span class="tv">${STATS[i]}</span></div>`,
    )
    .join("");
  const bars = BARS.map(
    (h, i) => `<div class="col"><div class="bar" style="--h:${h}%;--n:${i}"></div></div>`,
  ).join("");
  return `<style>
  :root{--ink:#2a2318;--muted:#75695a;--paper:#fffbf4;--card:#fbf2e2;--line:#eddcbf;--accent:#e37400;--accent-soft:#fde9cc;--accent-deep:#a65400;--bar:#f9ab00;--search:#1a73e8;--search-soft:#e3edfd;--pending:#c9b896}
  html.dark{--ink:#f3eadc;--muted:#b0a28d;--paper:#1c1710;--card:#251e14;--line:#3b3020;--accent:#ffa94d;--accent-soft:#3d2a10;--accent-deep:#ffcf8a;--bar:#f2a516;--search:#8ab4f8;--search-soft:#1d2a40;--pending:#5c5040}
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
  .halves{display:grid;grid-template-columns:1fr 1fr;gap:0}
  .half{padding:10px 14px 12px;min-width:0}
  .half+.half{border-left:1px solid var(--line)}
  .ht{font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:.07em;margin-bottom:6px}
  .search .ht{color:var(--search)}
  .visit .ht{color:var(--accent-deep)}
  .row,.rh{display:grid;grid-template-columns:1fr auto auto;gap:8px;align-items:baseline;font-size:12px}
  .rh{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;font-weight:700;padding-bottom:3px;border-bottom:1px solid var(--line)}
  .row{padding:4px 0;border-bottom:1px dashed var(--line);opacity:0;transform:translateX(-6px);animation:slide 9s ease-out infinite;animation-delay:calc(var(--n)*.35s)}
  .q{color:var(--search);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .num{font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
  .pending{margin-top:7px;display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--muted)}
  .pending b{width:22px;height:9px;border-radius:2px;background:repeating-linear-gradient(135deg,var(--pending) 0 3px,transparent 3px 6px);border:1px dashed var(--pending)}
  .tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
  .tile{background:var(--card);border:1px solid var(--line);border-radius:9px;padding:5px 7px;display:flex;flex-direction:column;opacity:0;transform:translateY(4px);animation:settle 9s ease-out infinite;animation-delay:calc(1.2s + var(--n)*.3s)}
  .tl{font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tv{font-size:14px;font-weight:800;font-variant-numeric:tabular-nums}
  .chart{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;height:54px;margin-top:8px;border-bottom:1px solid var(--line)}
  .col{display:flex;align-items:flex-end}
  .bar{width:100%;height:var(--h);border-radius:3px 3px 0 0;background:var(--bar);transform-origin:bottom;transform:scaleY(.04);animation:grow 9s ease-out infinite;animation-delay:calc(2s + var(--n)*.2s)}
  .join{display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 14px;border-top:1px solid var(--line);font-size:11.5px;opacity:0;animation:settle 9s ease-out infinite;animation-delay:3.6s}
  .join code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--accent-soft);color:var(--accent-deep);border-radius:6px;padding:1px 7px;font-weight:700}
  .join .l{color:var(--search)}
  .join .r{color:var(--accent-deep)}
  .foot{padding:0 14px 12px;font-size:11px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;text-align:center}
  @keyframes slide{0%,4%{opacity:0;transform:translateX(-6px)}14%,100%{opacity:1;transform:translateX(0)}}
  @keyframes settle{0%,4%{opacity:0;transform:translateY(4px)}14%,100%{opacity:1;transform:translateY(0)}}
  @keyframes grow{0%,10%{transform:scaleY(.04)}36%,100%{transform:scaleY(1)}}
  @media (prefers-reduced-motion:reduce){.row,.tile,.bar,.join{animation:none;opacity:1;transform:none}}
  @media (max-width:420px){.halves{grid-template-columns:1fr}.half+.half{border-left:0;border-top:1px solid var(--line)}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.reportTitle}</h2>
<div class="report"><div class="head"><span class="chip"><i></i>${s.propertyChip}</span><span class="range">${s.rangeChip}</span></div><div class="halves"><div class="half search"><div class="ht">${s.searchTitle}</div><div class="rh"><span>${s.queryHead[0]}</span><span>${s.queryHead[1]}</span><span>${s.queryHead[2]}</span></div>${rows}<div class="pending"><b></b>${s.pendingLabel}</div></div><div class="half visit"><div class="ht">${s.visitTitle}</div><div class="tiles">${tiles}</div><div class="chart" aria-hidden="true">${bars}</div></div></div><div class="join"><span class="l">●</span><code>${PAGE}</code><span class="r">●</span></div><div class="foot">${s.footnote}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const GOOGLE_ANALYTICS_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Google Analytics & Search Console Ana — your site, both sides of the click",
    tagline: "Reads the Google Analytics properties and Search Console sites you connect. Changes nothing.",
    about:
      "Ask me how the website is doing and I read both halves of the story. Search Console tells me how you show up in Google before anyone clicks: the searches, impressions, clicks, average position, and which pages Google has or hasn't indexed. Google Analytics tells me what visitors do once they arrive: sessions, where they came from, engagement, key events, and who is on the site right now. I put the two together page by page, name the property, date range and time zone behind every number, and finish with the one or two things worth doing. I only read: when something needs changing, I tell you exactly where.",
    reportTitle: "What a report looks like",
    propertyChip: "example.com · GA4",
    rangeChip: "28 days",
    searchTitle: "Google Search",
    visitTitle: "On the site",
    queryHead: ["Query", "Clicks", "Pos."],
    statLabels: ["Sessions", "Engaged", "Key events"],
    pendingLabel: "Newest days not in yet",
    footnote: "joined by page path · read-only",
    needTitle: "What I need from you",
    needs: [
      "The agent computer's own Google Cloud project, set up once by an owner or admin: I walk you through it in chat, one step at a time. It carries the quota my reports use.",
      "A Google account that can open the Analytics property and the Search Console site, connected once from my card (an agent computer owner/admin or my owner does this). Keep both permissions ticked on Google's screen.",
      "Which property or site you mean when there are several: I'll list what the connected account can open and ask.",
      "What counts as a success for you, if it isn't one of the property's key events: I report what Google Analytics records and say so.",
    ],
    askTitle: "Try asking",
    asks: [
      "How did the website do last month compared to the month before?",
      "Which searches bring us clicks, and what do those visitors do next?",
      "Is our new pricing page indexed in Google yet?",
    ],
  }),
  ja: render({
    headline: "Google アナリティクス & Search Console Ana — クリックの前と後を、まとめて",
    tagline: "接続した Google アナリティクスのプロパティと Search Console のサイトを読み取ります。何も変更しません。",
    about:
      "ウェブサイトの調子を聞いてください。両面から読み取ります。Search Console からは、クリックされる前に Google でどう表示されているか — 検索語句、表示回数、クリック数、平均掲載順位、どのページがインデックスされているか、いないか。Google アナリティクスからは、訪れたあと何をしたか — セッション、流入元、エンゲージメント、キーイベント、今サイトにいる人。この 2 つをページごとに結びつけ、すべての数字にプロパティ、期間、タイムゾーンを添え、取り組む価値のあることを 1〜2 点にまとめます。私は読み取るだけです。変更が必要なときは、どこで何をすればよいかを正確にお伝えします。",
    reportTitle: "レポートのかたち",
    propertyChip: "example.com · GA4",
    rangeChip: "28 日間",
    searchTitle: "Google 検索",
    visitTitle: "サイト内",
    queryHead: ["検索語句", "クリック", "順位"],
    statLabels: ["セッション", "エンゲージ", "キーイベント"],
    pendingLabel: "直近の数日は未反映",
    footnote: "ページパスで結合 · 読み取り専用",
    needTitle: "必要なもの",
    needs: [
      "エージェントコンピューター自身の Google Cloud プロジェクト — オーナーまたは管理者が一度設定します。チャットで 1 ステップずつ案内します。レポートに使う割り当てはそのプロジェクトのものです。",
      "アナリティクスのプロパティと Search Console のサイトを開ける Google アカウント — 私のカードから一度接続します（エージェントコンピューターのオーナー／管理者、または私のオーナーが行います）。Google の画面では両方の権限にチェックを入れたままにしてください。",
      "プロパティやサイトが複数あるときは、どれを指すか — 接続アカウントが開ける一覧を出して確認します。",
      "プロパティのキーイベント以外を成果と考えている場合は、その定義 — 私は Google アナリティクスが記録した内容を報告し、その旨を明記します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "先月のウェブサイトの成果を、その前の月と比べて教えて",
      "どの検索語句からクリックが来ていて、その訪問者は次に何をしている？",
      "新しい料金ページはもう Google にインデックスされている？",
    ],
  }),
  "zh-CN": render({
    headline: "Google Analytics 和 Search Console Ana — 点击前后，一并看清",
    tagline: "读取你连接的 Google Analytics 媒体资源和 Search Console 网站。不做任何更改。",
    about:
      "问我网站表现如何，我会从两面来读。Search Console 告诉我在有人点击之前你在 Google 中如何呈现：搜索查询、展示次数、点击次数、平均排名，以及哪些页面已被或未被 Google 编入索引。Google Analytics 告诉我访问者来了之后做了什么：会话、来源、互动、关键事件，以及此刻有谁在网站上。我按页面把两者结合起来，为每个数字注明媒体资源、日期范围和时区，最后给出一两件值得做的事。我只读取：需要更改时，我会准确告诉你在哪里改。",
    reportTitle: "一份报告长什么样",
    propertyChip: "example.com · GA4",
    rangeChip: "28 天",
    searchTitle: "Google 搜索",
    visitTitle: "网站内",
    queryHead: ["查询", "点击", "排名"],
    statLabels: ["会话", "互动", "关键事件"],
    pendingLabel: "最近几天尚未计入",
    footnote: "按页面路径关联 · 只读",
    needTitle: "需要你提供什么",
    needs: [
      "智能体电脑自己的 Google Cloud 项目——由所有者或管理员设置一次，我会在聊天中一步步引导。我的报告使用该项目的配额。",
      "一个能打开该 Analytics 媒体资源和 Search Console 网站的 Google 账号——在我的卡片上连接一次即可（由智能体电脑所有者／管理员或我的所有者操作）。在 Google 的页面上请保持两项权限都勾选。",
      "有多个媒体资源或网站时，你指的是哪一个——我会列出已连接账号能打开的范围并询问。",
      "如果你所说的「成果」不是媒体资源的关键事件之一，请告诉我它的定义——我汇报的是 Google Analytics 记录的内容，并会注明这一点。",
    ],
    askTitle: "可以这样问",
    asks: [
      "网站上个月表现如何？和前一个月比呢？",
      "哪些搜索给我们带来了点击？这些访问者接下来做了什么？",
      "我们新的价格页面已经被 Google 编入索引了吗？",
    ],
  }),
};
