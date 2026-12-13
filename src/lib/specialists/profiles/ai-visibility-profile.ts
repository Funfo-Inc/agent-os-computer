import type { Locale } from "@/lib/i18n/locales";
import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

const copy = {
  en: {
    name: "AI Visibility Ivy", tagline: "Which brands does AI recommend, and which buying question should you answer next?",
    example: "Example · five answers to one prompt", mentioned: "Brand mentioned", cited: "Own website cited", rivalCited: "Competitor website cited",
    setup: "Bring your website, competitors and buying questions. Ivy compares the same answers and drafts copy for gaps that recur. Connect DataForSEO to sample ChatGPT Search, Google AI Mode or the Claude web-search API.",
    ask: "Try asking", prompts: ["Run this prompt five times in Japanese and show where our brand appears.", "Where do competitors get cited more often? Draft the first page we should improve."],
  },
  ja: {
    name: "AI検索分析 Ivy", tagline: "AI検索で競合より紹介が少ないのはどの質問？ どのページから改善する？",
    example: "集計例 · 同じ質問への5件の回答", mentioned: "ブランドへの言及", cited: "自社サイトの引用", rivalCited: "競合サイトの引用",
    setup: "自社サイト、競合、購入前によく聞かれる質問を教えてください。同じ回答を比較し、差が繰り返し現れる質問から改善案を書きます。DataForSEO に接続して ChatGPT Search、Google AI モード、Claude のウェブ検索 API の回答を調べます。",
    ask: "質問してみる", prompts: ["この質問を日本語で5回試して、自社が何番目に紹介されたか教えて。", "競合が多く引用される質問を調べ、最初に直すページの原稿を書いて。"],
  },
  "zh-CN": {
    name: "AI 搜索分析 Ivy", tagline: "AI 在哪些问题上更常推荐竞对？我们应该先补哪一页？",
    example: "示例 · 同一问题的五次回答", mentioned: "提及品牌", cited: "引用自家官网", rivalCited: "引用竞对官网",
    setup: "告诉 Ivy 你的官网、主要竞对，以及顾客购买前常问的问题。她会对比同一批回答，先为反复落后的问题写文案。连接 DataForSEO 后，可采集 ChatGPT Search、Google AI 模式或 Claude 网页搜索 API 的回答。",
    ask: "试着问", prompts: ["用日语问同一个问题五次，看看我们的品牌排在什么位置。", "竞对在哪些问题上更常被引用？帮我起草最该补的那一页。"],
  },
};

export function visibilityProfile(locale: Locale): string {
  const s = copy[locale];
  const track = (label: string, hits: boolean[]) => `<div class="track"><span>${label}</span><div class="dots" aria-hidden="true">${hits.map(hit => `<i class="${hit ? "hit" : ""}"></i>`).join("")}</div><b>${hits.filter(Boolean).length}/5</b></div>`;
  return `<style>
    :root{--ink:#39284d;--paper:#faf7fc;--rule:#dbcee2;--fill:#77459a;font:15px/1.5 system-ui,sans-serif;color:var(--ink)}
    html.dark{--ink:#eee4f5;--paper:#282030;--rule:#584661;--fill:#c899e3}
    body{margin:0}.card{max-width:700px;padding:22px;background:var(--paper);border:1px solid var(--rule);border-radius:20px}
    .hero{display:flex;align-items:center;gap:16px}.mark{width:65px;flex:none}.mark svg{width:100%;height:auto}
    h1{margin:0;font-size:1.5rem}p{margin:8px 0 15px}.hero p{margin:3px 0}
    figure{margin:18px 0;padding:14px;border-block:1px solid var(--rule)}figcaption{font-size:.82rem;margin-bottom:9px}
    .track{display:grid;grid-template-columns:minmax(0,1fr) auto 3ch;align-items:center;gap:10px;margin:7px 0}
    .dots{display:flex;gap:4px}.dots i{width:12px;height:12px;border:1px solid var(--rule);border-radius:50%}.dots .hit{background:var(--fill);animation:appear .55s ease-out backwards}.hit:nth-child(3){animation-delay:.15s}.hit:nth-child(5){animation-delay:.3s}
    @keyframes appear{from{transform:scale(.35);opacity:.2}}@media(prefers-reduced-motion:reduce){.dots .hit{animation:none}}
    h2{font-size:1rem;margin:0 0 6px}.ask{display:inline-flex;align-items:center;gap:5px;margin:3px 6px 3px 0;padding:6px 10px;border:1px solid var(--rule);border-radius:10px;cursor:pointer}.ask-copy{width:12px;flex:none}
  </style><article class="card"><header class="hero"><div class="mark">${specialistMarkSvg("ai-visibility")}</div><div><h1>${s.name}</h1><p>${s.tagline}</p></div></header>
  <figure><figcaption>${s.example}</figcaption>${track(s.mentioned, [true, false, true, false, true])}${track(s.cited, [false, false, true, false, false])}${track(s.rivalCited, [true, true, false, true, true])}</figure>
  <p>${s.setup}</p><h2>${s.ask}</h2>${askChipsHtml(s.prompts)}</article>${ASK_COPY_SNIPPET}`;
}
