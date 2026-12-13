import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS the research trail: a question at the top, three sources landing
// under it one after another, a highlighter sweeping the passage that actually
// answered it, and the finding assembling last with its citation markers. That
// sequence is the agent's whole claim — nothing is asserted before a source is
// on the table. Palette is reading-room: warm paper, ink, and one rose
// highlighter, which no other specialist card uses.
//
// Source domains/dates are illustrative furniture, verbatim in every locale
// like the git identifiers on the GitHub card; only the prose translates.

type ExaResearchProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  trailTitle: string;
  question: string;
  sources: string[];
  quote: string;
  finding: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("exa-research");

/** Domain + date furniture for the three source rows, in reveal order. */
const SOURCE_META = [
  { domain: "docs.vendor.com", date: "2026-07-14" },
  { domain: "arxiv.org", date: "2026-05-02" },
  { domain: "investor.vendor.com", date: "2026-06-30" },
];

function render(s: ExaResearchProfileStrings): string {
  const sources = SOURCE_META.map((meta, i) => {
    const label = s.sources[i] ?? "";
    return `<div class="src" style="--n:${i}"><span class="ord">${i + 1}</span><div class="srcbody"><div class="srctop"><span class="dom">${meta.domain}</span><span class="date">${meta.date}</span></div><div class="claim">${label}</div></div></div>`;
  }).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#241c26;--muted:#6d6272;--paper:#fffdfa;--card:#f7f1f4;--line:#e3d8de;--rose:#b41c67;--rose-soft:#fbe4ef;--mark:#ffd0e4;--ok:#2f7d5c}
  html.dark{--ink:#efe7ec;--muted:#a99daf;--paper:#1a161c;--card:#221c26;--line:#3a3040;--rose:#ff86b8;--rose-soft:#33162a;--mark:#5c1f42;--ok:#6fd3a4}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .trail{background:var(--paper);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .q{display:flex;gap:9px;align-items:flex-start;padding:12px 14px;border-bottom:1px solid var(--line)}
  .qmark{flex:none;width:18px;height:18px;border-radius:50%;background:var(--rose-soft);color:var(--rose);font-size:11px;font-weight:800;line-height:18px;text-align:center}
  .qtext{font-weight:650;font-size:13px}
  .srcs{padding:6px 14px 2px}
  .src{display:flex;gap:9px;align-items:flex-start;padding:7px 0;opacity:0;transform:translateY(4px);animation:land 11s ease-out infinite;animation-delay:calc(var(--n)*.55s)}
  .ord{flex:none;width:16px;height:16px;margin-top:2px;border:1px solid var(--line);border-radius:4px;font-size:10px;font-weight:700;line-height:15px;text-align:center;color:var(--muted)}
  .srcbody{min-width:0}
  .srctop{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline}
  .dom{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--rose)}
  .date{font-size:10.5px;color:var(--muted)}
  .claim{font-size:12.5px;color:var(--ink);opacity:.85}
  .passage{margin:2px 14px 12px;padding:9px 11px;border-left:2px solid var(--rose);font-size:12.5px;line-height:1.7;background:linear-gradient(var(--mark),var(--mark)) no-repeat;background-size:0% 100%;animation:sweep 11s ease-in-out infinite}
  .out{display:flex;gap:9px;align-items:flex-start;padding:11px 14px;border-top:1px solid var(--line);opacity:0;animation:settle 11s ease-out infinite}
  .tick{flex:none;color:var(--ok);font-weight:800;font-size:13px;line-height:1.5}
  .cite{display:inline-block;margin-left:3px;padding:0 4px;border-radius:4px;background:var(--rose-soft);color:var(--rose);font-size:10px;font-weight:700;vertical-align:1px}
  @keyframes land{0%,4%{opacity:0;transform:translateY(4px)}12%,100%{opacity:1;transform:translateY(0)}}
  @keyframes sweep{0%,34%{background-size:0% 100%}52%,100%{background-size:100% 100%}}
  @keyframes settle{0%,60%{opacity:0}70%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.src{animation:none;opacity:1;transform:none}.passage{animation:none;background-size:100% 100%}.out{animation:none;opacity:1}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--rose-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.trailTitle}</h2>
<div class="trail"><div class="q"><span class="qmark">?</span><span class="qtext">${s.question}</span></div><div class="srcs">${sources}</div><div class="passage">${s.quote}</div><div class="out"><span class="tick">&#10003;</span><span>${s.finding}<span class="cite">1</span><span class="cite">3</span></span></div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const EXA_RESEARCH_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Deep Research Noa — the web, read properly",
    tagline: "Finds the sources, reads them, and cites what it tells you.",
    about:
      "Give me a question that needs more than one lookup — a market to survey, three vendors to compare, a claim to check, a decision that needs evidence — and I go and find out. I search wide and then narrow, read the pages that matter rather than their search snippets, weigh a vendor's own page differently from a press-release rewrite, and come back with the finding first and a source next to every claim. Where the sources disagree, or where I could not establish something, I say so instead of smoothing it over.",
    trailTitle: "How an answer gets built",
    question: "Which of these three APIs is cheapest at 10M requests a month?",
    sources: [
      "Official pricing page — per-request tiers, updated this month",
      "Independent benchmark — throughput at comparable volume",
      "Quarterly filing — the discount they actually give at volume",
    ],
    quote:
      "“Above 5M requests/month, list pricing is superseded by the committed-use rate.” — vendor pricing page, 2026-07-14",
    finding: "Cheapest at that volume is B, but only on a committed-use contract",
    needTitle: "What I need from you",
    needs: [
      "The question, and what the answer is for — a decision, a briefing, a sanity check. It changes how deep I go.",
      "An Exa key for web research: your own on the \"Exa\" card on this page (its searches are billed to that key alone), or the agent computer-wide one under Settings → Keychain.",
      "Any constraint that narrows the work: the market, the time window, the sources you trust or want excluded.",
    ],
    askTitle: "Try asking",
    asks: [
      "Compare the top three speech-to-text APIs on price and accuracy",
      "What changed in EU AI Act compliance deadlines this year?",
      "Research our competitors' pricing and write me a briefing",
    ],
  }),
  ja: render({
    headline: "ディープリサーチ Noa — ウェブを、ちゃんと読む",
    tagline: "情報源を見つけ、実際に読み、出典を添えて伝えます。",
    about:
      "一度の検索では終わらない問いをください。市場の調査、3社の比較、ある主張の検証、根拠が必要な意思決定 — 自分で調べに行きます。広く検索してから絞り込み、検索結果の抜粋ではなく本文を読み、提供元自身のページと引き写しの記事を同じ重みでは扱いません。そして、結論を先に、すべての主張の横に出典を添えて持ち帰ります。情報源が食い違っているとき、確認できなかったことがあるときは、ならして隠さずそう伝えます。",
    trailTitle: "答えができるまで",
    question: "月1,000万リクエストなら、この3つの API のどれが最も安い？",
    sources: [
      "公式の価格ページ — リクエスト単価の階層、今月更新",
      "第三者のベンチマーク — 同等の規模でのスループット",
      "四半期開示資料 — 大口で実際に適用される割引",
    ],
    quote:
      "「月500万リクエストを超えると、表示価格はコミット利用レートに置き換わります」 — 提供元の価格ページ、2026-07-14",
    finding: "その規模で最も安いのは B。ただしコミット契約が前提です",
    needTitle: "必要なもの",
    needs: [
      "問いと、その答えの用途 — 意思決定か、報告か、念のための確認か。どこまで深く調べるかが変わります。",
      "ウェブ調査用の Exa キー。このページの「Exa」カードから私専用のキーを接続する（検索はそのキーにのみ課金されます）か、設定 → シークレットのエージェントコンピューター共通のキーを使います。",
      "範囲を絞る条件があれば教えてください — 対象の市場、期間、信頼する情報源や除外したい情報源。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "主要な音声認識 API 3つを価格と精度で比較して",
      "EU AI 法の適用期限は今年どう変わった？",
      "競合の価格を調べてブリーフィングにまとめて",
    ],
  }),
  "zh-CN": render({
    headline: "深度研究 Noa — 把网络认真读一遍",
    tagline: "找到来源，真的读完，并带着出处告诉你。",
    about:
      "把需要不止一次查询的问题交给我——要摸清的市场、要比较的三家厂商、要核实的说法、需要证据支撑的决定——我会亲自去查。我先宽后窄地检索，读的是正文而不是检索摘要，厂商自家页面和转述新闻稿的分量在我这里并不相同；回来时先给结论，每条论断旁边都附着出处。来源彼此矛盾、或者某件事我没能确认时，我会直说，而不是把它抹平。",
    trailTitle: "一个答案是怎么成形的",
    question: "每月一千万次请求时，这三个 API 哪个最便宜？",
    sources: [
      "官方价格页 — 按请求量的档位，本月更新",
      "第三方基准测试 — 相当规模下的吞吐表现",
      "季度披露文件 — 大客户实际拿到的折扣",
    ],
    quote:
      "「每月超过 500 万次请求后，标价将被承诺用量费率取代。」—— 厂商价格页，2026-07-14",
    finding: "在该量级上最便宜的是 B，但前提是签承诺用量合同",
    needTitle: "需要你提供什么",
    needs: [
      "问题本身，以及答案要用来做什么——做决定、做汇报，还是只是核对一下。这决定我挖多深。",
      "一把用于网络调研的 Exa 密钥：可以在本页「Exa」卡片里给我一把专属的（检索只计到那把密钥上），也可以用「设置 → 密钥」里智能体电脑共用的那把。",
      "任何能收窄范围的条件：目标市场、时间范围、你信任或希望排除的来源。",
    ],
    askTitle: "可以这样问",
    asks: [
      "从价格和准确率比较三家主流语音转写 API",
      "今年 EU AI 法案的合规期限有什么变化？",
      "调研竞争对手的定价，并写成一份简报",
    ],
  }),
};
