import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Lark is messaging: the centerpiece is a tiny chat thread — your ask on the
// right, the specialist typing (the only animation), then the result with a
// Docs chip — followed by the surfaces it covers and the two identities it
// can act under (the workspace app, or you). Lark blue, bubble geometry.

type LarkProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  threadTitle: string;
  threadAsk: string;
  threadDone: string;
  threadChip: string;
  surfacesTitle: string;
  identityTitle: string;
  botTitle: string;
  botCap: string;
  userTitle: string;
  userCap: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

// Locale-independent product surfaces (kept verbatim across locales, like the
// backtick identifiers in the instructions).
const SURFACES = [
  "Messenger",
  "Docs",
  "Base",
  "Sheets",
  "Calendar",
  "Mail",
  "Tasks",
  "Wiki",
  "Drive",
];

const MARK = specialistMarkSvg("lark");

function render(s: LarkProfileStrings): string {
  const surfaces = SURFACES.map((x) => `<span class="sf">${x}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#101c36;--muted:#5a688a;--paper:#ffffff;--card:#edf1fb;--edge:#16294f;--line:#d7ddee;--blue:#3370ff;--blue-soft:#e3ebff}
  html.dark{--ink:#e8edf9;--muted:#93a1c4;--paper:#1e2534;--card:#19202e;--edge:#8496bd;--line:#303c56;--blue:#5c8dff;--blue-soft:#223258}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .thread{display:flex;flex-direction:column;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px}
  .msg{max-width:82%;border-radius:12px;padding:6px 10px;font-size:12.5px;line-height:1.5}
  .me{align-self:flex-end;background:var(--blue);color:#fff;border-bottom-right-radius:4px}
  .bot{align-self:flex-start;background:var(--paper);border:1px solid var(--line);border-bottom-left-radius:4px}
  .typing{display:flex;gap:4px;padding:10px 12px}
  .td{width:6px;height:6px;border-radius:50%;background:var(--muted);animation:tk 1.4s steps(1,end) infinite;animation-delay:var(--d)}
  .chip-doc{display:inline-block;margin-top:5px;background:var(--blue-soft);color:var(--blue);border-radius:999px;padding:1px 9px;font-size:11px;font-weight:700}
  .surfaces{display:flex;flex-wrap:wrap;gap:6px}
  .sf{border:1px solid var(--line);border-radius:999px;background:var(--paper);padding:2px 9px;font-size:11px;font-weight:600}
  .ids{display:flex;gap:10px;flex-wrap:wrap}
  .id{flex:1;min-width:190px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:8px 10px}
  .id b{display:block;font-size:12.5px}
  .id span{font-size:11px;color:var(--muted);line-height:1.45}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--blue-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes tk{0%,60%,100%{opacity:.25}20%,40%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.td{animation:none;opacity:.6}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.threadTitle}</h2>
<div class="thread">
  <div class="msg me">${s.threadAsk}</div>
  <div class="msg bot typing"><span class="td" style="--d:0s"></span><span class="td" style="--d:.2s"></span><span class="td" style="--d:.4s"></span></div>
  <div class="msg bot">${s.threadDone}<br><span class="chip-doc">${s.threadChip}</span></div>
</div>
<h2>${s.surfacesTitle}</h2>
<div class="surfaces">${surfaces}</div>
<h2>${s.identityTitle}</h2>
<div class="ids">
  <div class="id"><b>${s.botTitle}</b><span>${s.botCap}</span></div>
  <div class="id"><b>${s.userTitle}</b><span>${s.userCap}</span></div>
</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const LARK_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Lark Leo — your hands inside Lark",
    tagline:
      "Messenger, Docs, Base, Sheets, Calendar, Mail and more — done from this chat.",
    about:
      "I operate Lark/Feishu for this agent computer: sending messages, creating and editing docs, updating Base tables and Sheets, managing calendar, mail, tasks, and Wiki. I can also help configure this agent computer's other agents.",
    threadTitle: "How a task flows",
    threadAsk: "Turn this week's plan into a doc and share it with the team",
    threadDone: "Done — created the doc and shared it in the group.",
    threadChip: "Weekly plan — Docs",
    surfacesTitle: "Where I work",
    identityTitle: "Whose name I act under",
    botTitle: "As the agent computer app",
    botCap: "Shared work runs under the app's name — the default.",
    userTitle: "As you (opt-in)",
    userCap:
      "Personal mail, calendar, Drive — only after your explicit sign-in. The login belongs to this agent alone; if you share the agent, anyone chatting with it acts through that login, so I warn you first.",
    needTitle: "What I need from you",
    needs: [
      "A one-time Lark setup, right here in chat — up to two QR scans: the first creates this agent's own Lark app, the second signs in and grants permissions.",
      "Extra permissions when a task needs them — bundled into a single QR scan.",
    ],
    askTitle: "Try asking",
    asks: [
      "Set up Lark for me — create the app and sign me in",
      "Send a reminder to the ops group",
      "Create a doc summarizing this week's plan",
      "Add today's numbers to our tracking Base",
    ],
  }),
  ja: render({
    headline: "Lark Leo — Lark の中のあなたの手",
    tagline:
      "Messenger・Docs・Base・Sheets・Calendar・Mail など、このチャットから操作します。",
    about:
      "このエージェントコンピューターの Lark/Feishu を操作します。メッセージ送信、ドキュメントの作成・編集、Base テーブルや Sheets の更新、カレンダー・メール・タスク・Wiki の管理まで。他のエージェントの設定のお手伝いもできます。",
    threadTitle: "依頼の流れ",
    threadAsk: "今週の計画をドキュメントにまとめて、チームに共有して",
    threadDone: "完了 — ドキュメントを作成してグループに共有しました。",
    threadChip: "週次計画 — Docs",
    surfacesTitle: "対応領域",
    identityTitle: "どの名義で動くか",
    botTitle: "アプリとして",
    botCap: "共有の作業はアプリ名義で実行します — これが既定です。",
    userTitle: "あなたとして（要同意）",
    userCap:
      "メール・カレンダー・Drive などの個人操作は、明示的なサインイン後のみ。ログインはこのエージェント専用です。エージェントを共有すると、チャットする全員がそのログインで操作できるため、必ず事前にお知らせします。",
    needTitle: "必要なもの",
    needs: [
      "初回のみの Lark セットアップ（このチャット内で完結）— QR スキャンは最大 2 回。1 回目でこのエージェント専用の Lark アプリを作成し、2 回目でサインインと権限付与を行います。",
      "タスクに応じた追加の権限 — 1 回の QR スキャンにまとめて要求します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "Lark をセットアップして — アプリ作成とサインインを案内して",
      "運営グループにリマインドを送って",
      "今週の計画をまとめたドキュメントを作って",
      "今日の数字をトラッキング用の Base に追加して",
    ],
  }),
  "zh-CN": render({
    headline: "Lark Leo — 你在 Lark 里的双手",
    tagline: "Messenger、Docs、Base、Sheets、Calendar、Mail 等，都能在这个聊天里完成。",
    about:
      "我为本智能体电脑操作 Lark/Feishu：发送消息、创建和编辑文档、更新 Base 表格和 Sheets、管理日历、邮件、任务和 Wiki。我还能帮忙配置本智能体电脑的其他智能体。",
    threadTitle: "任务的流转",
    threadAsk: "把本周计划整理成文档并分享给团队",
    threadDone: "完成——已创建文档并分享到群里。",
    threadChip: "周计划 — Docs",
    surfacesTitle: "覆盖范围",
    identityTitle: "以谁的身份行动",
    botTitle: "以智能体电脑应用",
    botCap: "共享工作以应用名义执行——这是默认方式。",
    userTitle: "以你的身份（需同意）",
    userCap:
      "邮件、日历、Drive 等个人操作仅在你明确登录后进行。登录只属于这个智能体；如果你共享该智能体，与它对话的任何人都会通过该登录操作，所以我会先提醒你。",
    needTitle: "需要你提供什么",
    needs: [
      "一次性的 Lark 设置（在这个聊天里完成）——最多扫码两次：第一次创建这个智能体专属的 Lark 应用，第二次完成登录并授予权限。",
      "任务需要时的额外权限——合并到一次扫码中请求。",
    ],
    askTitle: "可以这样问",
    asks: [
      "帮我设置 Lark——创建应用并引导我登录",
      "给运营群发一条提醒",
      "创建一份总结本周计划的文档",
      "把今天的数据加到我们的跟踪 Base 里",
    ],
  }),
};
