import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card IS the one rule this agent never bends: nothing goes out without a
// person. A draft sits in a composer with X's length ring filling; an amber
// approval strip slides in under it and its Approve button presses; then the
// draft turns into the live post, a "Live" badge lands and the counts appear.
// Ink-black and paper-white like X itself, with the approval amber the chat's
// own chat uses as the only colour — no other specialist card is
// monochrome-plus-amber (github and vercel, the other neutral marks, use green
// diffs and a deploy log).
//
// The counts and the handle are furniture, verbatim in every locale; only the
// labels, the sample post and the prose translate.

type XProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  draftLabel: string;
  post: string;
  approvalLabel: string;
  approveLabel: string;
  liveLabel: string;
  metricLabels: [string, string, string, string];
  footnote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("x");
const HANDLE = "@yourbrand";
const COUNTS = ["12", "48", "316", "9.4K"];

function render(s: XProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  const metrics = s.metricLabels
    .map((label, i) => `<span class="m"><b>${COUNTS[i]}</b> ${label}</span>`)
    .join("");
  return `<style>
  :root{--ink:#0f1419;--muted:#536471;--paper:#ffffff;--card:#f7f9f9;--line:#e1e8ed;--amber:#b45309;--amber-soft:#fef3c7;--amber-line:#f2c46b;--ok:#0f1419}
  html.dark{--ink:#e7e9ea;--muted:#8b98a5;--paper:#000000;--card:#16181c;--line:#2f3336;--amber:#fbbf24;--amber-soft:#2b2110;--amber-line:#7a5a12;--ok:#e7e9ea}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:800;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .stage{position:relative;background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:14px;overflow:hidden}
  .who{display:flex;align-items:center;gap:9px;font-size:13px}
  .av{width:30px;height:30px;border-radius:50%;background:var(--ink);flex:none}
  .who b{font-weight:800}
  .who span{color:var(--muted)}
  .badge{margin-left:auto;font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;border:1px solid var(--line);color:var(--muted)}
  .badge .d{animation:hideA 10s infinite}
  .post{margin:10px 0 0;font-size:14.5px;line-height:1.5;white-space:pre-line}
  .row{display:flex;align-items:center;gap:10px;margin-top:10px;font-size:12px;color:var(--muted)}
  .ring{width:20px;height:20px;flex:none}
  .ring circle{fill:none;stroke-width:3}
  .ring .bg{stroke:var(--line)}
  .ring .fg{stroke:var(--ink);stroke-dasharray:56.5;stroke-dashoffset:56.5;transform:rotate(-90deg);transform-origin:center;animation:fill 10s ease-out infinite}
  .metrics{display:flex;gap:14px;margin-top:10px;padding-top:9px;border-top:1px solid var(--line);font-size:12px;color:var(--muted);opacity:0;animation:showM 10s infinite}
  .metrics b{color:var(--ink);font-weight:800}
  .approve{display:flex;align-items:center;gap:10px;margin-top:12px;padding:8px 10px;border:1px solid var(--amber-line);background:var(--amber-soft);border-radius:12px;font-size:12px;color:var(--amber);font-weight:700;opacity:0;transform:translateY(6px);animation:strip 10s infinite}
  .approve .btn{margin-left:auto;background:var(--ink);color:var(--paper);border-radius:999px;padding:4px 12px;font-weight:800;animation:press 10s infinite}
  .live{position:absolute;top:14px;right:14px;font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;background:var(--ink);color:var(--paper);opacity:0;transform:scale(.7);animation:land 10s infinite}
  .foot{margin-top:10px;font-size:11px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  @keyframes fill{0%,4%{stroke-dashoffset:56.5}26%,100%{stroke-dashoffset:22}}
  @keyframes strip{0%,24%{opacity:0;transform:translateY(6px)}32%,58%{opacity:1;transform:translateY(0)}66%,100%{opacity:0;transform:translateY(-4px)}}
  @keyframes press{0%,46%{transform:scale(1)}50%{transform:scale(.88)}54%,100%{transform:scale(1)}}
  @keyframes land{0%,62%{opacity:0;transform:scale(.7)}70%,96%{opacity:1;transform:scale(1)}100%{opacity:0}}
  @keyframes showM{0%,68%{opacity:0}78%,96%{opacity:1}100%{opacity:0}}
  @keyframes hideA{0%,60%{opacity:1}64%,100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.ring .fg{animation:none;stroke-dashoffset:22}.approve{animation:none;opacity:1;transform:none}.approve .btn,.badge .d{animation:none}.live,.metrics{animation:none;opacity:1;transform:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="who"><span class="av" aria-hidden="true"></span><b>${HANDLE}</b><span class="badge"><span class="d">${s.draftLabel}</span></span></div><span class="live">${s.liveLabel}</span><p class="post">${s.post}</p><div class="row"><svg class="ring" viewBox="0 0 20 20" aria-hidden="true"><circle class="bg" cx="10" cy="10" r="9"/><circle class="fg" cx="10" cy="10" r="9"/></svg><span>${s.footnote}</span></div><div class="approve"><span>${s.approvalLabel}</span><span class="chat-reply">${s.approveLabel}</span></div><div class="metrics">${metrics}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const X_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "X Xavi — your X account, with you in the loop",
    tagline: "Posts, threads and replies through X's official API. Nothing goes out without your approval.",
    about:
      "Tell me what you want to say and I draft it in your account's voice — a single post, a thread, or a reply to someone who mentioned you. You see the exact text in chat; it goes live only when someone approves it. I read your mentions and DMs so nobody waits for an answer, and answer DMs only from people who wrote first, and I report how your posts do: likes, replies, reposts and impressions, with what worked and an idea for next time. I work through X's official API on your own developer app — never by driving x.com in a browser, which X suspends accounts for.",
    demoTitle: "From conversation to publication",
    draftLabel: "Draft",
    post: "Our spring menu is here 🌸\nThree new dishes, all week. Which one are you trying first?",
    approvalLabel: "You",
    approveLabel: "Please publish it.",
    liveLabel: "Live",
    metricLabels: ["replies", "reposts", "likes", "views"],
    footnote: "86 / 280 · about $0.015",
    needTitle: "What I need from you",
    needs: [
      "An X developer account for the account I post as (console.x.com), with prepaid credits — X bills it per request: about $0.015 a post, $0.20 with a link. A spending limit there keeps me inside a budget.",
      "The app's four keys pasted into the X card on my page, after its permissions are set to “Read, write and Direct Messages” — or “Read and write” if I shouldn't touch DMs.",
      "Someone to approve posts and DMs when I ask — every post, DM and delete waits for a person.",
      "Your voice: a few posts you like, words you never use, and whether links or hashtags are welcome.",
    ],
    askTitle: "Try asking",
    asks: [
      "Draft three posts announcing our spring menu",
      "Any DMs or mentions waiting for an answer? Draft replies",
      "How did last week's posts do?",
    ],
  }),
  ja: render({
    headline: "X Xavi — X アカウントの運用を、あなたの承認つきで",
    tagline: "X の公式 API で投稿・スレッド・返信。あなたの承認なしには何も公開しません。",
    about:
      "伝えたいことを教えてください。アカウントの口調で下書きします — 1 件の投稿でも、スレッドでも、メンションしてくれた人への返信でも。正確な文面がチャットに表示され、誰かが承認したときだけ公開されます。メンションと DM を読んで返信を待たせず（DM に返信するのは先にメッセージをくれた人だけです）、投稿の反応（いいね・返信・リポスト・インプレッション）を、うまくいった点と次へのアイデアつきでレポートします。作業はご自身の開発者アプリで X の公式 API を通して行います。ブラウザで x.com を操作することはありません。X はそうしたアカウントを凍結するためです。",
    demoTitle: "会話から投稿へ",
    draftLabel: "下書き",
    post: "春メニューが始まりました 🌸\n新作 3 品、今週いっぱい。どれから試しますか？",
    approvalLabel: "あなた",
    approveLabel: "公開してください。",
    liveLabel: "公開中",
    metricLabels: ["返信", "リポスト", "いいね", "表示"],
    footnote: "86 / 280 · 約 $0.015",
    needTitle: "必要なもの",
    needs: [
      "投稿するアカウントの X 開発者アカウント（console.x.com）とプリペイドのクレジット — X はリクエストごとに請求します（投稿は約 $0.015、リンク付きは $0.20）。利用上限額を設定しておけば予算内に収まります。",
      "権限を「読み書きおよびダイレクトメッセージ」（DM を扱わせないなら「読み取りと書き込み」）に設定したあとのアプリの 4 つのキーを、私のページの X カードに貼り付けること。",
      "依頼したときに投稿や DM を承認してくれる人 — 投稿・DM・削除は、あなたの指示に従います。",
      "アカウントの口調：好きな投稿をいくつか、使わない言葉、リンクやハッシュタグを入れてよいか。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "春メニューの告知投稿を 3 案作って",
      "返信待ちの DM やメンションはある？返信を下書きして",
      "先週の投稿の反応はどうだった？",
    ],
  }),
  "zh-CN": render({
    headline: "X Xavi — 运营你的 X 账号，每一步由你把关",
    tagline: "通过 X 官方 API 发帖、串推和回复。没有你的批准，什么都不会发出。",
    about:
      "告诉我你想说什么，我会用账号的语气起草——一条帖子、一组串推，或者给提及你的人的回复。确切的文字会显示在聊天中，只有有人批准后才会发布。我会读取提及和私信，不让任何人久等回复（私信只回复先发来消息的人），并汇报帖子的表现：点赞、回复、转帖和曝光，附上哪些有效以及下次的想法。我通过你自己的开发者应用使用 X 官方 API 工作——绝不在浏览器里操作 x.com，X 会因此封禁账号。",
    demoTitle: "从会话到发布",
    draftLabel: "草稿",
    post: "春季菜单上线了 🌸\n三道新菜，整周供应。你想先试哪一道？",
    approvalLabel: "你",
    approveLabel: "请发布。",
    liveLabel: "已发布",
    metricLabels: ["回复", "转帖", "点赞", "浏览"],
    footnote: "86 / 280 · 约 $0.015",
    needTitle: "需要你提供什么",
    needs: [
      "我发帖所用账号的 X 开发者账号（console.x.com）和预付额度——X 按请求收费：每条帖子约 $0.015，带链接 $0.20。在那里设置消费上限，就能让我控制在预算内。",
      "在把权限设为“Read, write and Direct Messages”（如果不让我处理私信，则设为“Read and write”）之后，把应用的四个密钥粘贴到我页面上的 X 卡片里。",
      "在我请求时批准帖子和私信的人——发帖、私信和删除操作遵循你的指示。",
      "你的语气：几条你喜欢的帖子、绝不使用的词，以及是否欢迎链接或话题标签。",
    ],
    askTitle: "可以这样问",
    asks: [
      "起草三条宣布春季菜单的帖子",
      "有没有等待回复的私信或提及？帮我起草回复",
      "上周的帖子表现如何？",
    ],
  }),
};
