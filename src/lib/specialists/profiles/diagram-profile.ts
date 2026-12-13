import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS a diagram being drawn: on a dotted drafting grid the steps of
// an approval flow appear one by one, the arrows draw themselves between
// them, a "needs fixing" branch loops back, and then a dot travels the main
// path — the Live trace the agent's own pages play. That sequence is the
// agent's claim: it does not describe how things work, it draws them, laid
// out and checked. Below it, the ten kinds of diagram it draws, as chips.
// Palette is drafting paper and one chartreuse ink (the template's pinned
// hue) that no other specialist card is built on; the loop-back runs in a
// muted rose so the branch reads as the exception.

type DiagramProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  boardTitle: string;
  /** Request → Review → Approve, and the Fix step the branch loops through. */
  steps: [string, string, string, string];
  branch: string;
  typesTitle: string;
  types: string[];
  explainer: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("diagram");

function render(s: DiagramProfileStrings): string {
  const [request, review, approve, fix] = s.steps;
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const types = s.types.map((t) => `<span class="type">${t}</span>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1f2318;--muted:#676d5c;--paper:#fbfcf6;--card:#f3f5ea;--line:#dfe4cf;--dot:#d3d9c0;--accent:#5f7d1c;--accent-soft:#ecf3d9;--node:#ffffff;--rose:#b4536a;--rose-soft:#f8e8ec}
  html.dark{--ink:#eef1e6;--muted:#a3aa96;--paper:#171a13;--card:#1f241a;--line:#323a29;--dot:#323a29;--accent:#b5dd5f;--accent-soft:#26301a;--node:#22281c;--rose:#ec8fa6;--rose-soft:#3a2229}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .board{background-color:var(--paper);background-image:radial-gradient(var(--dot) 1px,transparent 1.2px);background-size:14px 14px;border:1px solid var(--line);border-radius:16px;padding:10px 8px}
  .board svg{display:block;width:100%;height:auto}
  .n rect{fill:var(--node);stroke:var(--accent);stroke-width:1.4}
  .n text{fill:var(--ink);font-size:11px;font-weight:700;text-anchor:middle;dominant-baseline:central}
  .n.fix rect{stroke:var(--rose);fill:var(--rose-soft)}
  .n{opacity:0;animation:appear 9s ease-out infinite;animation-delay:calc(var(--i)*.45s)}
  .e{fill:none;stroke:var(--accent);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:var(--len);stroke-dashoffset:var(--len);animation:draw 9s ease-in-out infinite;animation-delay:calc(var(--i)*.45s)}
  .e.loop{stroke:var(--rose);stroke-dasharray:4 4;stroke-dashoffset:0;opacity:0;animation-name:appear}
  .head{fill:var(--accent);opacity:0;animation:appear 9s ease-out infinite;animation-delay:calc(var(--i)*.45s + .5s)}
  .head.loop{fill:var(--rose)}
  .lbl{font-size:9.5px;font-weight:600;fill:var(--rose);opacity:0;animation:appear 9s ease-out infinite;animation-delay:2.6s}
  .trace{fill:var(--accent);opacity:0;animation:trace 9s linear infinite}
  @keyframes appear{0%,4%{opacity:0;transform:translateY(3px)}12%,94%{opacity:1;transform:none}100%{opacity:0}}
  @keyframes draw{0%,6%{stroke-dashoffset:var(--len)}16%,94%{stroke-dashoffset:0}100%{stroke-dashoffset:0;opacity:0}}
  @keyframes trace{0%,44%{opacity:0;transform:translateX(0)}47%{opacity:1;transform:translateX(0)}78%{opacity:1;transform:translateX(150px)}82%,100%{opacity:0;transform:translateX(150px)}}
  .n,.head,.lbl{transform-box:fill-box}
  @media (prefers-reduced-motion:reduce){.n,.head,.lbl{animation:none;opacity:1}.e{animation:none;stroke-dashoffset:0}.trace{display:none}}
  .types{display:flex;flex-wrap:wrap;gap:6px}
  .type{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600}
  .type.page{background:transparent;border-style:dashed;color:var(--accent)}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--accent-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.boardTitle}</h2>
<div class="board"><svg viewBox="0 0 330 132" role="img" aria-label="${request} → ${review} → ${approve}">
<path class="e" style="--i:1;--len:26" d="M92 30 H118"/><path class="head" style="--i:1" d="M124 30 l-6 -3.5 v7 z"/>
<path class="e" style="--i:2;--len:26" d="M208 30 H234"/><path class="head" style="--i:2" d="M240 30 l-6 -3.5 v7 z"/>
<path class="e loop" style="--i:3" d="M167 47 V91"/><path class="head loop" style="--i:3" d="M167 97 l-3.5 -6 h7 z"/>
<path class="e loop" style="--i:4" d="M124 114 H49 V53"/><path class="head loop" style="--i:4" d="M49 47 l-3.5 6 h7 z"/>
<text class="lbl" x="174" y="72">${s.branch}</text>
<circle class="trace" cx="92" cy="30" r="4"/>
<g class="n" style="--i:0"><rect x="8" y="13" width="84" height="34" rx="9"/><text x="50" y="30">${request}</text></g>
<g class="n" style="--i:1"><rect x="124" y="13" width="84" height="34" rx="9"/><text x="166" y="30">${review}</text></g>
<g class="n" style="--i:2"><rect x="240" y="13" width="84" height="34" rx="9"/><text x="282" y="30">${approve}</text></g>
<g class="n fix" style="--i:3"><rect x="124" y="97" width="84" height="32" rx="9"/><text x="166" y="113">${fix}</text></g>
</svg></div>
<h2>${s.typesTitle}</h2>
<div class="types">${types}<span class="type page">${s.explainer}</span></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const DIAGRAM_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Diagram Dana — how things work, drawn",
    tagline: "Draws workflows, system maps, sequences, data flows, schemas and timelines as interactive pages.",
    about:
      "Tell me about a process, a system, a schedule, or a database — or hand me a document, a repository, or a Mermaid sketch — and I draw it as a page you can explore: pan and zoom, follow one path, switch light and dark, export a PNG or SVG. I pick the kind of diagram that answers your question, ask before inventing a date, an amount or a rule, and check every diagram in a real browser before I hand it over. When you want the answer itself as a page, I make a one-page explainer with the conclusion first.",
    boardTitle: "How a diagram gets drawn",
    steps: ["Request", "Review", "Approve", "Fix"],
    branch: "needs fixing",
    typesTitle: "What I draw",
    types: [
      "Workflow",
      "Lifecycle",
      "Sequence",
      "Data flow",
      "Architecture",
      "ERD",
      "Class",
      "Tree",
      "Timeline",
      "Waterfall",
    ],
    explainer: "One-page explainer",
    needTitle: "What I need from you",
    needs: [
      "What the picture should answer, and who will read it — that decides which diagram fits.",
      "The facts to draw from: the steps and who owns them, the systems, the tables, or the timestamps — or a document, a repository, or a Mermaid sketch. I ask rather than invent anything missing.",
      "Nothing to connect or pay for: I draw on this agent computer.",
    ],
    askTitle: "Try asking",
    asks: [
      "Draw our month-end closing as a workflow, with who approves what",
      "Map how a sale moves from the POS to freee to the bank",
      "Turn this Mermaid sequence diagram into an interactive page",
    ],
  }),
  ja: render({
    headline: "図解 Dana — 仕組みを一枚の図に",
    tagline: "ワークフロー、システム構成、シーケンス、データフロー、DB 設計、タイムラインをインタラクティブな図にします。",
    about:
      "業務の流れ、システム、スケジュール、データベースについて教えてください。資料やリポジトリ、Mermaid のスケッチを渡してもらっても構いません。パン・ズームし、経路をたどり、ライト／ダークを切り替え、PNG や SVG で書き出せるページとして描きます。問いに答える図の種類を選び、日付・金額・ルールを推測で埋める前に確認し、渡す前にすべての図を実際のブラウザで確認します。答えそのものをページで欲しいときは、結論から始まる一枚の解説ページを作ります。",
    boardTitle: "図ができるまで",
    steps: ["申請", "確認", "承認", "修正"],
    branch: "不備あり",
    typesTitle: "描ける図",
    types: [
      "ワークフロー",
      "ライフサイクル",
      "シーケンス",
      "データフロー",
      "構成図",
      "ER 図",
      "クラス図",
      "ツリー",
      "タイムライン",
      "ウォーターフォール",
    ],
    explainer: "一枚の解説ページ",
    needTitle: "必要なもの",
    needs: [
      "その図が何に答えるもので、誰が読むのか — それでどの図が合うかが決まります。",
      "描くための事実：手順と担当者、システム、テーブル、時刻。または資料、リポジトリ、Mermaid のスケッチ。足りないことは推測せずに確認します。",
      "接続や課金は不要です。このエージェントコンピューターの上で描きます。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "月次締めの流れを、誰が何を承認するか分かるワークフローにして",
      "売上が POS から freee、銀行へどう流れるかを図にして",
      "この Mermaid のシーケンス図をインタラクティブなページにして",
    ],
  }),
  "zh-CN": render({
    headline: "图解 Dana — 把运作方式画出来",
    tagline: "把工作流、系统架构、时序、数据流、数据库结构和时间线做成可交互的图。",
    about:
      "告诉我一个流程、一个系统、一份日程或一个数据库——或者把文档、代码仓库、Mermaid 草图交给我——我会把它画成一个可以探索的页面：平移缩放、沿一条路径查看、切换浅色和深色、导出 PNG 或 SVG。我会选能回答你问题的那种图，在编造日期、金额或规则之前先问你，并在交付前用真实浏览器检查每一张图。想把答案本身做成一页时，我会做一页结论先行的讲解页。",
    boardTitle: "一张图是怎么画出来的",
    steps: ["申请", "审核", "批准", "修改"],
    branch: "有问题",
    typesTitle: "我能画的图",
    types: ["工作流", "生命周期", "时序图", "数据流", "架构图", "ER 图", "类图", "树状图", "时间线", "瀑布图"],
    explainer: "一页讲解页",
    needTitle: "需要你提供什么",
    needs: [
      "这张图要回答什么、给谁看——这决定了用哪种图。",
      "作图依据的事实：步骤和负责人、系统、数据表或时间点——或者一份文档、一个代码仓库、一张 Mermaid 草图。缺的东西我会问，不会编。",
      "不需要连接或付费：我就在这台智能体电脑上作图。",
    ],
    askTitle: "可以这样问",
    asks: [
      "把我们的月结流程画成工作流，标出谁审批什么",
      "画出一笔销售从 POS 到 freee 再到银行的流向",
      "把这张 Mermaid 时序图做成可交互的页面",
    ],
  }),
};
