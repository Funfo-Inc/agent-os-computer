import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Zapier is one gesture: a signal leaves one app and lands in another. The
// card is built around a single Zap — a trigger chip and an action chip
// joined by a wire through the bolt — and the travelling pulse on that wire
// is the only animation. Ember red-orange (the closest slot to Zapier's
// brand the hue wheel had left) on cool neutral paper; deliberately not
// moneyforward's warm ledger orange, and no brand yellow.

type ZapierProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  flowTitle: string;
  triggerLabel: string;
  triggerApp: string;
  actionLabel: string;
  actionApp: string;
  domains: { label: string; caption: string }[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("zapier");

// The same bolt as the avatar emblem (blob.ts), re-drawn as the Zap's centre
// node so the card and the mark carry one identity.
const BOLT =
  '<svg viewBox="-8 -8 16 16" aria-hidden="true"><path fill="currentColor" d="M1.6 -5.8 L-3.8 0.9 L-0.7 0.9 L-1.6 5.8 L3.8 -0.9 L0.7 -0.9 Z"/></svg>';

function render(s: ZapierProfileStrings): string {
  const chip = (k: string, v: string) =>
    `<div class="chip"><span class="chip-k">${k}</span><span class="chip-v">${v}</span></div>`;
  const domains = s.domains
    .map(
      (d) =>
        `<div class="dom"><span class="dom-label">${d.label}</span><span class="dom-cap">${d.caption}</span></div>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#241d1a;--muted:#77695f;--paper:#ffffff;--card:#f6f1ed;--line:#e7ddd5;--ember:#df3d17;--ember-soft:#fde4da}
  html.dark{--ink:#f3ece7;--muted:#b1a49a;--paper:#2a2320;--card:#241e1b;--line:#453b34;--ember:#ff7a54;--ember-soft:#3d2118}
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
  .zap{flex:1.2;min-width:250px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column}
  .z-title{font-size:11px;font-weight:700;letter-spacing:.16em;text-align:center;border-bottom:1px dashed var(--line);padding-bottom:6px}
  .z-lane{display:flex;align-items:center;margin:auto 0;padding:16px 0}
  .chip{flex:1;min-width:0;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 9px}
  .chip-k{display:block;font-size:10px;font-weight:800;letter-spacing:.1em;color:var(--ember)}
  .chip-v{display:block;font-size:12px;font-weight:600;line-height:1.35}
  .wire{flex:0 0 26px;height:2px;background:var(--line);position:relative}
  .pulse{position:absolute;top:-2px;left:0;width:6px;height:6px;border-radius:999px;background:var(--ember);animation:travel 2.8s infinite}
  .pulse.p2{animation-delay:1.4s}
  .bolt{flex:none;width:30px;height:30px;border-radius:999px;background:var(--ember-soft);border:1px solid var(--line);color:var(--ember);display:flex;align-items:center;justify-content:center}
  .bolt svg{width:18px;height:18px;display:block}
  .doms{flex:1;min-width:180px;display:flex;flex-direction:column;gap:8px}
  .dom{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:7px 10px}
  .dom-label{display:block;font-weight:700;font-size:13px}
  .dom-cap{color:var(--muted);font-size:11px;line-height:1.4}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--ember-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes travel{0%{left:0;opacity:0}15%{opacity:1}55%,100%{left:20px;opacity:0}}
  @media (prefers-reduced-motion:reduce){.pulse{animation:none;opacity:0}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="desk">
  <div class="zap"><div class="z-title">${s.flowTitle}</div><div class="z-lane">${chip(s.triggerLabel, s.triggerApp)}<div class="wire"><span class="pulse"></span></div><span class="bolt" aria-hidden="true">${BOLT}</span><div class="wire"><span class="pulse p2"></span></div>${chip(s.actionLabel, s.actionApp)}</div></div>
  <div class="doms">${domains}</div>
</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const ZAPIER_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Zapier Zoe — your apps, wired together",
    tagline:
      "Runs actions across Slack, HubSpot, Notion, Google Sheets, and thousands more — through your own Zapier tools.",
    about:
      "I work through this agent computer's Zapier connection: the tools you curate on your Zapier MCP server are exactly the actions I can run — searching records, sending messages, adding rows, updating deals — across the apps Zapier connects. I say what I'm about to run before anything writes into another system, and if a tool you need isn't there yet, I'll walk you through adding it on the Zapier side, step by step.",
    flowTitle: "ONE ZAP",
    triggerLabel: "WHEN",
    triggerApp: "New lead in HubSpot",
    actionLabel: "THEN",
    actionApp: "Message #sales in Slack",
    domains: [
      { label: "Messaging & docs", caption: "Slack, Gmail, Notion, Google Sheets" },
      { label: "CRM & sales", caption: "HubSpot, Salesforce, Pipedrive" },
      {
        label: "Anything Zapier connects",
        caption: "thousands of apps — you pick the tools",
      },
    ],
    needTitle: "What I need from you",
    needs: [
      "Authorize the Zapier connection from my detail page — one sign-in, no keys to paste.",
      "Add the tools you want me to use on your Zapier server (I'll walk you through it in chat).",
      "Your OK before I run anything that writes into another app.",
    ],
    askTitle: "Try asking",
    asks: [
      "Set up my Zapier tools with me",
      "Add this lead to HubSpot",
      "Post a summary to Slack",
    ],
  }),
  ja: render({
    headline: "Zapier Zoe — アプリをつないで動かす",
    tagline:
      "Slack・HubSpot・Notion・Google スプレッドシートなど数千のアプリを、あなたの Zapier ツールで操作します。",
    about:
      "このエージェントコンピューターの Zapier 接続を通じて働きます。Zapier MCP サーバーにあなたが追加したツールが、そのまま私の実行できるアクションです — レコードの検索、メッセージ送信、行の追加、商談の更新など、Zapier がつなぐアプリ全体が対象です。他のシステムへ書き込む前には必ず実行内容をお伝えします。必要なツールがまだ無ければ、Zapier 側での追加手順をチャットで一つずつご案内します。",
    flowTitle: "ザップの流れ",
    triggerLabel: "トリガー",
    triggerApp: "HubSpot に新しいリード",
    actionLabel: "アクション",
    actionApp: "Slack の #sales に通知",
    domains: [
      { label: "メッセージ & ドキュメント", caption: "Slack・Gmail・Notion・スプレッドシート" },
      { label: "CRM & 営業", caption: "HubSpot・Salesforce・Pipedrive" },
      { label: "Zapier がつなぐすべて", caption: "数千のアプリから、使うツールをあなたが選択" },
    ],
    needTitle: "必要なもの",
    needs: [
      "詳細ページからの Zapier 接続の認可 — サインインひとつ、キーの貼り付けは不要です。",
      "使ってほしいツールの Zapier サーバーへの追加（手順はチャットでご案内します）。",
      "他のアプリへ書き込む操作の前の、あなたの承認。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "Zapier のツールを一緒に設定して",
      "このリードを HubSpot に追加して",
      "要約を Slack に投稿して",
    ],
  }),
  "zh-CN": render({
    headline: "Zapier Zoe — 把应用连起来干活",
    tagline:
      "通过你自己的 Zapier 工具，操作 Slack、HubSpot、Notion、Google 表格等数千款应用。",
    about:
      "我通过本智能体电脑的 Zapier 连接开展工作：你在 Zapier MCP 服务器上添加的工具，就是我能执行的动作——搜索记录、发送消息、新增行、更新商机，覆盖 Zapier 连接的所有应用。任何写入其他系统的操作，我都会先说明再执行；如果你需要的工具还没有，我会在聊天里一步步带你在 Zapier 侧添加。",
    flowTitle: "一条 ZAP",
    triggerLabel: "触发",
    triggerApp: "HubSpot 出现新线索",
    actionLabel: "动作",
    actionApp: "发消息到 Slack #sales",
    domains: [
      { label: "消息与文档", caption: "Slack、Gmail、Notion、Google 表格" },
      { label: "CRM 与销售", caption: "HubSpot、Salesforce、Pipedrive" },
      { label: "Zapier 连接的一切", caption: "数千款应用，工具由你挑选" },
    ],
    needTitle: "需要你提供什么",
    needs: [
      "在我的详情页授权 Zapier 连接——一次登录，无需粘贴密钥。",
      "把想让我用的工具添加到你的 Zapier 服务器（我会在聊天里带你完成）。",
      "在我写入其他应用之前，你的确认。",
    ],
    askTitle: "可以这样问",
    asks: ["和我一起配置 Zapier 工具", "把这条线索加进 HubSpot", "把摘要发到 Slack"],
  }),
};
