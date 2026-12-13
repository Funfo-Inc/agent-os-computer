import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS one change being agreed. The top is the account the way Meta
// builds it: a campaign, its ad sets with the places they run (Facebook,
// Instagram) and a spend meter each, and a new ad sitting paused. Under it is
// the slip for one change, a daily budget shown as now → after. The loop is
// the agent's whole rule: the slip waits, the person says yes, and only then
// does the paused ad turn active and the meter move. Google Ads Max's card is
// a report filling in; this one is a yes being waited for.
//
// Palette: the template's pinned deep blue (hue 232) over cool paper, with
// Instagram's magenta on its placement chip, so the two networks read apart.
// No other specialist card pairs those two.
//
// The amounts on the slip are furniture, verbatim in every locale like the
// size stamp on the image card; only the labels and prose translate.

type MetaAdsProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  panelTitle: string;
  accountChip: string;
  campaign: string;
  adSets: [string, string];
  newAd: string;
  active: string;
  paused: string;
  slipLabel: string;
  slipAsk: string;
  slipYes: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("meta-ads");

/** The date preset on the panel: Meta's own name for it, same in every locale. */
const RANGE = "last_7d";

/** The change on the slip, same in every locale. */
const CHANGE = "¥5,000 → ¥6,000";

function render(s: MetaAdsProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1a1f33;--muted:#626a85;--paper:#f8f9fd;--card:#eef0fa;--line:#d8dcef;--accent:hsl(232 68% 54%);--accent-soft:#e2e6fb;--accent-deep:hsl(232 62% 38%);--ig:#d6336c;--ig-soft:#fbe3ec;--ok:#1f9d55;--ok-soft:#dcf5e6;--wait:#b7791f;--wait-soft:#fbf0d9}
  html.dark{--ink:#e7e9f5;--muted:#9aa1bd;--paper:#12141f;--card:#1a1d2c;--line:#2c3148;--accent:hsl(232 90% 76%);--accent-soft:#232a52;--accent-deep:hsl(232 95% 86%);--ig:#f783ac;--ig-soft:#3d1c2a;--ok:#5ccf8f;--ok-soft:#17361f;--wait:#f0c26a;--wait-soft:#3a2e12}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .panel{background:var(--paper);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .head{display:flex;gap:8px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);font-size:12px}
  .chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;background:var(--accent-soft);color:var(--accent-deep);font-weight:700}
  .chip i{width:7px;height:7px;border-radius:50%;background:var(--accent);display:inline-block}
  .range{margin-left:auto;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
  .tree{padding:10px 14px 4px;display:flex;flex-direction:column;gap:6px}
  .row{display:flex;align-items:center;gap:7px;min-height:28px;padding:4px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);font-size:12.5px}
  .l1{margin-left:16px}
  .l2{margin-left:32px;border-style:dashed}
  .nm{font-weight:650;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .l0 .nm{font-weight:800}
  .pl{flex:none;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:700}
  .fb{background:var(--accent-soft);color:var(--accent-deep)}
  .ig{background:var(--ig-soft);color:var(--ig)}
  .meter{margin-left:auto;flex:none;width:64px;height:6px;border-radius:999px;background:var(--line);overflow:hidden}
  .meter b{display:block;height:100%;width:var(--w);border-radius:999px;background:var(--accent)}
  .meter b.up{animation:more 10s ease-in-out infinite}
  .st{margin-left:auto;flex:none;padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:700}
  .on{background:var(--ok-soft);color:var(--ok)}
  .off{background:var(--wait-soft);color:var(--wait)}
  .sw{display:inline-grid;margin-left:auto;flex:none}
  .sw>span{grid-area:1/1;margin:0;justify-self:end}
  .sw .a{animation:before 10s ease-in-out infinite}
  .sw .b{opacity:0;animation:after 10s ease-in-out infinite}
  .slip{display:flex;align-items:center;gap:8px;margin:6px 14px 0;padding:8px 12px;border:1px solid var(--accent);border-radius:12px;background:var(--accent-soft);font-size:12.5px}
  .lbl{font-weight:700;color:var(--accent-deep)}
  .val{font-weight:800;font-variant-numeric:tabular-nums}
  .foot{padding:8px 14px 12px;font-size:11px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  @keyframes before{0%,44%{opacity:1}50%,94%{opacity:0}100%{opacity:1}}
  @keyframes after{0%,44%{opacity:0}50%,94%{opacity:1}100%{opacity:0}}
  @keyframes more{0%,52%{width:var(--w)}62%,94%{width:calc(var(--w) + 14%)}100%{width:var(--w)}}
  @media (prefers-reduced-motion:reduce){.sw .a,.sw .b,.meter b.up{animation:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.panelTitle}</h2>
<div class="panel"><div class="head"><span class="chip"><i></i>${s.accountChip}</span><span class="range">${RANGE}</span></div><div class="tree"><div class="row l0"><span class="nm">${s.campaign}</span><span class="st on">${s.active}</span></div><div class="row l1"><span class="nm">${s.adSets[0]}</span><span class="pl fb">Facebook</span><span class="pl ig">Instagram</span><span class="meter"><b class="up" style="--w:58%"></b></span></div><div class="row l1"><span class="nm">${s.adSets[1]}</span><span class="pl ig">Instagram</span><span class="meter"><b style="--w:41%"></b></span></div><div class="row l2"><span class="nm">${s.newAd}</span><span class="sw"><span class="st off a">${s.paused}</span><span class="st on b">${s.active}</span></span></div></div><div class="slip"><span class="lbl">${s.slipLabel}</span><span class="val">${CHANGE}</span><span class="sw"><span class="st off a">${s.slipAsk}</span><span class="st on b">${s.slipYes}</span></span></div><div class="foot">${s.footnote}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const META_ADS_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Meta Ads Milo — your Facebook and Instagram ads, explained",
    tagline: "Reports on the ad accounts you connect, and the changes you agree to.",
    about:
      "Ask me how a campaign is doing and I read the numbers through Meta's own ads tools: campaigns, ad sets and ads, spend and budgets, results and what each one cost, audiences, creatives and the Ads Library. I name the ad account, the dates and the currency behind every figure, and I finish with the one or two changes worth making. Say yes and I make them: pausing and starting, budgets, audiences, new campaigns and ads. I show each change as now → after first, what I create starts paused, and I never work in Ads Manager with a browser.",
    panelTitle: "How a change goes",
    accountChip: "Spring sale · JPY",
    campaign: "Spring sale — Sales",
    adSets: ["Tokyo · 25–44", "Past visitors"],
    newAd: "New ad: spring video",
    active: "Active",
    paused: "Paused",
    slipLabel: "Daily budget",
    slipAsk: "Waiting for your yes",
    slipYes: "You said yes",
    footnote: "now → after · created paused · changed only after your yes",
    needTitle: "What I need from you",
    needs: [
      "Your own Meta app with the ads use case, and a system user with the Employee role in your business portfolio. I walk you through it in chat, one step at a time.",
      "One access token from that system user, pasted into my Meta Ads card (an agent computer owner/admin or my owner does this). It never goes in a chat message.",
      "An ad account Meta has opened its ads tools for. Meta is still rolling them out one ad account at a time, and nothing on my side can switch one on.",
      "Which ad account and period you mean when there are several. I list what the token reaches and ask.",
    ],
    askTitle: "Try asking",
    asks: [
      "How did our Facebook and Instagram ads do last week compared with the week before?",
      "Which ads spent the most without a result in the last 30 days?",
      "Pause the ads that spent money without a result, after showing me the list.",
    ],
  }),
  ja: render({
    headline: "Meta 広告 Milo — Facebook と Instagram の広告を、読める形に",
    tagline: "接続した広告アカウントをレポートし、同意した変更を行います。",
    about:
      "キャンペーンの調子を聞いてください。数字は Meta 公式の広告ツールで読み取ります — キャンペーン、広告セット、広告、消化金額と予算、結果とその単価、オーディエンス、クリエイティブ、広告ライブラリまで。すべての数字に広告アカウント・期間・通貨を添え、最後に取り組む価値のある変更を 1〜2 点にまとめます。同意いただければ、一時停止と再開、予算、オーディエンス、新しいキャンペーンや広告の作成は私が行います。各変更はまず「現在 → 変更後」でお見せし、作成したものは一時停止の状態で始まります。広告マネージャをブラウザーで操作することはありません。",
    panelTitle: "変更の進み方",
    accountChip: "春のセール · JPY",
    campaign: "春のセール — 売上",
    adSets: ["東京 · 25–44 歳", "過去の訪問者"],
    newAd: "新しい広告：春の動画",
    active: "アクティブ",
    paused: "一時停止",
    slipLabel: "1 日の予算",
    slipAsk: "同意をお待ちしています",
    slipYes: "同意いただきました",
    footnote: "現在 → 変更後 · 作成は一時停止で · 変更は同意の後だけ",
    needTitle: "必要なもの",
    needs: [
      "広告のユースケースを追加した自社の Meta アプリと、ビジネスポートフォリオの「社員」ロールのシステムユーザー。チャットで 1 ステップずつご案内します。",
      "そのシステムユーザーのアクセストークン 1 つ — 私の Meta 広告カードに貼り付けます（エージェントコンピューターのオーナー／管理者、または私のオーナーが行います）。チャットのメッセージには書かないでください。",
      "Meta が広告ツールを開放済みの広告アカウント。Meta は広告アカウントごとに順次開放している途中で、こちら側で有効にすることはできません。",
      "アカウントや期間が複数あるときは、どれを指すか — トークンが届く一覧を出して確認します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "先週の Facebook と Instagram の広告の成果を、その前の週と比べて教えて",
      "過去 30 日で、結果が出ないまま消化金額が多かった広告は？",
      "結果が出ないまま費用だけかかった広告を、一覧を見せてから一時停止して",
    ],
  }),
  "zh-CN": render({
    headline: "Meta 广告 Milo — 把 Facebook 和 Instagram 广告说清楚",
    tagline: "汇报你连接的广告账户，并执行你同意的更改。",
    about:
      "问我某个广告系列表现如何，我会通过 Meta 官方的广告工具读取数据——广告系列、广告组和广告、花费与预算、成效及其单次费用、受众、创意，以及广告资料库。我为每个数字注明广告账户、日期和币种，最后给出一两条值得做的调整。你同意后，暂停和启用、预算、受众、新建广告系列和广告都由我来做。每项更改我都会先以“现在 → 之后”展示给你，我创建的内容一开始都是暂停状态，而且我绝不用浏览器操作广告管理工具。",
    panelTitle: "一次更改怎么进行",
    accountChip: "春季促销 · JPY",
    campaign: "春季促销 — 销量",
    adSets: ["东京 · 25–44 岁", "过往访客"],
    newAd: "新广告：春季视频",
    active: "投放中",
    paused: "已暂停",
    slipLabel: "单日预算",
    slipAsk: "等你同意",
    slipYes: "你已同意",
    footnote: "现在 → 之后 · 创建即暂停 · 经你同意才更改",
    needTitle: "需要你提供什么",
    needs: [
      "你自己的 Meta 应用（已添加广告用例），以及商务管理平台中一个「员工」身份的系统用户。我会在聊天中一步步引导。",
      "该系统用户的一个访问令牌——粘贴到我的 Meta 广告卡片中（由智能体电脑所有者／管理员或我的所有者操作）。绝不要写在聊天消息里。",
      "一个 Meta 已开放广告工具的广告账户。Meta 仍在逐个广告账户开放，我这边无法把它打开。",
      "有多个账户或时间段时，你指的是哪一个——我会列出令牌能访问的范围并询问。",
    ],
    askTitle: "可以这样问",
    asks: [
      "我们的 Facebook 和 Instagram 广告上周表现如何？和前一周比呢？",
      "过去 30 天里哪些广告花费最多却没有成效？",
      "把花了钱却没有成效的广告暂停，先给我看清单。",
    ],
  }),
};
