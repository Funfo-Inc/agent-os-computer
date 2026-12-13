import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card shows the job end to end on one Page post: the draft sits under the
// Page's name, the person's "please post it" lands, the post goes live with
// its reactions, and a comment arrives that the Page answers. Facebook's own
// blue on white, with the Page name and counts as furniture (verbatim in every
// locale); only the labels, the sample post and the prose translate.
//
// It says "a Page" everywhere on purpose: Facebook has no way for an app to
// post to a personal profile, so the card never promises one.

type FacebookProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  draftLabel: string;
  liveLabel: string;
  post: string;
  youLabel: string;
  youSay: string;
  reactionsLabel: string;
  commentsLabel: string;
  comment: string;
  reply: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("facebook");
const PAGE = "Your Cafe";
const COMMENTER = "Aki";
const COUNTS = { reactions: "128", comments: "14" };

function render(s: FacebookProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1c1e21;--muted:#65676b;--paper:#ffffff;--card:#f0f2f5;--line:#dadde1;--blue:#1877f2;--blue-soft:#e7f0fd;--you:#e4e6eb}
  html.dark{--ink:#e4e6eb;--muted:#b0b3b8;--paper:#18191a;--card:#242526;--line:#3a3b3c;--blue:#4b9bff;--blue-soft:#1c2b41;--you:#3a3b3c}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:800;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 13px}
  .stage{position:relative;background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:14px;overflow:hidden}
  .who{display:flex;align-items:center;gap:9px;font-size:13px}
  .av{width:32px;height:32px;border-radius:50%;background:var(--blue);flex:none}
  .who b{font-weight:700}
  .badge{margin-left:auto;font-size:11px;font-weight:700;padding:2px 9px;border-radius:999px;border:1px solid var(--line);color:var(--muted);animation:hideD 12s infinite}
  .live{position:absolute;top:14px;right:14px;font-size:11px;font-weight:700;padding:2px 9px;border-radius:999px;background:var(--blue);color:#fff;opacity:0;transform:scale(.7);animation:land 12s infinite}
  .post{margin:10px 0 0;font-size:14.5px;line-height:1.5;white-space:pre-line}
  .you{display:flex;justify-content:flex-end;margin-top:12px;opacity:0;transform:translateY(6px);animation:you 12s infinite}
  .you span{background:var(--you);border-radius:16px;padding:5px 12px;font-size:12px}
  .you b{font-weight:700;margin-right:6px;color:var(--muted)}
  .counts{display:flex;justify-content:space-between;margin-top:10px;padding-top:8px;border-top:1px solid var(--line);font-size:12px;color:var(--muted);opacity:0;animation:counts 12s infinite}
  .counts .r::before{content:"";display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--blue);margin-right:5px;vertical-align:-1px}
  .cmt{margin-top:10px;display:flex;flex-direction:column;gap:6px;font-size:12.5px}
  .c{background:var(--card);border-radius:14px;padding:6px 11px;width:fit-content;max-width:88%;opacity:0;animation:c1 12s infinite}
  .c.page{margin-left:22px;background:var(--blue-soft);animation-name:c2}
  .c b{font-weight:700;margin-right:6px}
  @keyframes hideD{0%,40%{opacity:1}44%,100%{opacity:0}}
  @keyframes you{0%,14%{opacity:0;transform:translateY(6px)}20%,96%{opacity:1;transform:translateY(0)}100%{opacity:0}}
  @keyframes land{0%,40%{opacity:0;transform:scale(.7)}46%,96%{opacity:1;transform:scale(1)}100%{opacity:0}}
  @keyframes counts{0%,48%{opacity:0}56%,96%{opacity:1}100%{opacity:0}}
  @keyframes c1{0%,60%{opacity:0}66%,96%{opacity:1}100%{opacity:0}}
  @keyframes c2{0%,74%{opacity:0}80%,96%{opacity:1}100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.badge{animation:none;opacity:0}.live,.you,.counts,.c{animation:none;opacity:1;transform:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="who"><span class="av" aria-hidden="true"></span><b>${PAGE}</b><span class="badge">${s.draftLabel}</span></div><span class="live">${s.liveLabel}</span><p class="post">${s.post}</p><div class="you"><span><b>${s.youLabel}</b>${s.youSay}</span></div><div class="counts"><span class="r">${COUNTS.reactions} ${s.reactionsLabel}</span><span>${COUNTS.comments} ${s.commentsLabel}</span></div><div class="cmt"><div class="c"><b>${COMMENTER}</b>${s.comment}</div><div class="c page"><b>${PAGE}</b>${s.reply}</div></div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const FACEBOOK_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Facebook Fiona — your Facebook Page, run in conversation",
    tagline: "Posts, photos, videos and comment replies through Facebook's official API, as your Page.",
    about:
      "Tell me what you want to say and I draft it in your Page's voice — a post with photos, a video, or a link to share. You see the exact text in chat, and it goes out when you say so. I read the comments on your posts so nobody waits for an answer, keep the Page's description, hours, cover and profile picture current, and report how posts do: reactions, comments and shares, with what worked and an idea for next time. I post as your Page, never as a person — Facebook gives apps no way to post to a personal profile or a group — and only through the official API on your own Meta app, never by driving facebook.com in a browser.",
    demoTitle: "From conversation to your Page",
    draftLabel: "Draft",
    liveLabel: "Posted",
    post: "Our spring menu is here 🌸\nThree new dishes, all week. Which one are you trying first?",
    youLabel: "You",
    youSay: "Looks good, post it.",
    reactionsLabel: "reactions",
    commentsLabel: "comments",
    comment: "The sakura latte, obviously!",
    reply: "Great choice — see you this week ☕",
    needTitle: "What I need from you",
    needs: [
      "A Facebook Page, and a Facebook account with full control of it.",
      "Your own Meta app (developers.facebook.com, the “Manage everything on your Page” use case), switched to Live so everyone sees the posts. It's free, and Meta doesn't charge for posting.",
      "The app's App ID and App Secret and a token from the Graph API Explorer, pasted into the Facebook card on my page — never into a chat message.",
      "Your voice: a few posts you like, words you never use, and whether links and hashtags are welcome.",
    ],
    askTitle: "Try asking",
    asks: [
      "Draft a post announcing our spring menu, with these photos",
      "Any comments waiting for an answer? Draft replies",
      "Update our opening hours for the holidays",
      "How did last week's posts do?",
    ],
  }),
  ja: render({
    headline: "Facebook Fiona — Facebook ページの運用を、会話で",
    tagline: "Facebook の公式 API で、ページとして投稿・写真・動画・コメント返信。",
    about:
      "伝えたいことを教えてください。ページの口調で下書きします — 写真付きの投稿、動画、紹介したいリンクでも。正確な文面がチャットに表示され、あなたの指示で公開します。投稿についたコメントを読んで返信を待たせず、ページの説明・営業時間・カバー写真・プロフィール写真を最新に保ち、投稿の反応（リアクション・コメント・シェア）を、うまくいった点と次へのアイデアつきでレポートします。投稿するのはページとしてで、個人としてではありません（Facebook はアプリから個人のプロフィールやグループに投稿する方法を用意していません）。作業はご自身の Meta アプリで公式 API を通してだけ行い、ブラウザで facebook.com を操作することはありません。",
    demoTitle: "会話からページへ",
    draftLabel: "下書き",
    liveLabel: "投稿済み",
    post: "春メニューが始まりました 🌸\n新作 3 品、今週いっぱい。どれから試しますか？",
    youLabel: "あなた",
    youSay: "いいですね、投稿してください。",
    reactionsLabel: "件のリアクション",
    commentsLabel: "件のコメント",
    comment: "もちろん桜ラテ！",
    reply: "いいですね、今週お待ちしています ☕",
    needTitle: "必要なもの",
    needs: [
      "Facebook ページと、そのページをフルコントロールできる Facebook アカウント。",
      "ご自身の Meta アプリ（developers.facebook.com、ユースケース「ページのすべてを管理」）。誰にでも投稿が見えるよう、ライブモードに切り替えてください。無料で、投稿に Meta の料金はかかりません。",
      "アプリの App ID と App Secret、Graph API エクスプローラーのトークンを、私のページの Facebook カードに貼り付けること（チャットのメッセージには貼らないでください）。",
      "ページの口調：好きな投稿をいくつか、使わない言葉、リンクやハッシュタグを入れてよいか。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この写真で春メニューの告知投稿を下書きして",
      "返信待ちのコメントはある？返信を下書きして",
      "年末年始の営業時間に更新して",
      "先週の投稿の反応はどうだった？",
    ],
  }),
  "zh-CN": render({
    headline: "Facebook Fiona — 在对话中运营你的 Facebook 主页",
    tagline: "通过 Facebook 官方 API，以主页身份发帖、发照片和视频、回复评论。",
    about:
      "告诉我你想说什么，我会用主页的语气起草——带照片的帖子、视频，或者想分享的链接。确切的文字会显示在聊天中，按你的指示发布。我会读取帖子下的评论，不让任何人久等回复，保持主页的简介、营业时间、封面和头像为最新，并汇报帖子的表现：心情、评论和分享，附上哪些有效以及下次的想法。我以你的主页身份发帖，绝不以个人身份（Facebook 不提供让应用发布到个人主页或小组的方式），并且只通过你自己的 Meta 应用使用官方 API——绝不在浏览器里操作 facebook.com。",
    demoTitle: "从会话到你的主页",
    draftLabel: "草稿",
    liveLabel: "已发布",
    post: "春季菜单上线了 🌸\n三道新菜，整周供应。你想先试哪一道？",
    youLabel: "你",
    youSay: "不错，发布吧。",
    reactionsLabel: "个心情",
    commentsLabel: "条评论",
    comment: "当然是樱花拿铁！",
    reply: "好选择——这周见 ☕",
    needTitle: "需要你提供什么",
    needs: [
      "一个 Facebook 主页，以及对它拥有完全控制权的 Facebook 账号。",
      "你自己的 Meta 应用（developers.facebook.com，用例“Manage everything on your Page”），并切换为上线模式，让所有人都能看到帖子。它是免费的，Meta 不对发帖收费。",
      "把应用的 App ID、App Secret 和 Graph API 浏览器中的令牌粘贴到我页面上的 Facebook 卡片里——绝不要粘贴到聊天消息中。",
      "你的语气：几条你喜欢的帖子、绝不使用的词，以及是否欢迎链接和话题标签。",
    ],
    askTitle: "可以这样问",
    asks: [
      "用这些照片起草一条宣布春季菜单的帖子",
      "有没有等待回复的评论？帮我起草回复",
      "把营业时间更新为节假日时间",
      "上周的帖子表现如何？",
    ],
  }),
};
