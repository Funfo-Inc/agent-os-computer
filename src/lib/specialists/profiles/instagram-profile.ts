import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card shows what sets Isla apart from Facebook Fiona: nothing is answered
// without the person. One post sits under the account's story ring; a comment
// arrives with Isla's draft reply marked "Waiting for your OK"; the person's
// "Yes, send it" lands and the draft flips to "Sent" — the one animation. A
// line underneath says direct messages get the same treatment. Instagram's
// own sunset gradient (yellow → orange → magenta → purple) on its plain white
// or black, with the handle, commenter and counts as furniture (verbatim in
// every locale); only the labels, the sample texts and the prose translate.
//
// It never promises what Instagram gives apps no way to do: editing a caption,
// deleting a post, text-only posts or a personal account.

type InstagramProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  caption: string;
  likesLabel: string;
  commentsLabel: string;
  comment: string;
  draftLabel: string;
  draft: string;
  waitLabel: string;
  sentLabel: string;
  youLabel: string;
  youSay: string;
  dmLine: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("instagram");
const HANDLE = "yourcafe";
const COMMENTER = "aki.eats";
const COUNTS = { likes: "214", comments: "9" };

function render(s: InstagramProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#262626;--muted:#737373;--paper:#ffffff;--card:#fafafa;--line:#dbdbdb;--pink:#d62976;--wait:#9a5b00;--wait-bg:#fff3df;--you:#efefef;--grad:linear-gradient(45deg,#feda75 0%,#fa7e1e 25%,#d62976 55%,#962fbf 80%,#4f5bd5 100%)}
  html.dark{--ink:#f5f5f5;--muted:#a8a8a8;--paper:#000000;--card:#121212;--line:#363636;--pink:#ff5c9d;--wait:#ffc266;--wait-bg:#33240d;--you:#262626}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:800;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 13px}
  .stage{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:14px;overflow:hidden}
  .who{display:flex;align-items:center;gap:9px;font-size:13px}
  .ring{width:34px;height:34px;border-radius:50%;background:var(--grad);padding:2px;box-sizing:border-box;flex:none}
  .ring i{display:block;width:100%;height:100%;border-radius:50%;background:var(--paper);padding:2px;box-sizing:border-box}
  .ring i::after{content:"";display:block;width:100%;height:100%;border-radius:50%;background:#e8c9a8}
  .who b{font-weight:700}
  .post{display:flex;gap:12px;margin-top:11px;align-items:flex-start}
  .tile{width:74px;height:74px;flex:none;border-radius:6px;background:var(--grad);display:grid;place-items:center;font-size:28px;opacity:.92}
  .cap{font-size:13px;line-height:1.45}
  .cap b,.c b{font-weight:700;margin-right:6px}
  .stats{margin-top:5px;font-size:12px;color:var(--muted)}
  .stats .h{color:var(--pink)}
  .thread{margin-top:12px;padding-top:10px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:7px;font-size:12.5px}
  .draft{margin-left:22px;border:1.5px dashed var(--wait);border-radius:12px;padding:7px 11px;animation:settle 12s infinite}
  .dh{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:700;color:var(--muted);margin-bottom:2px}
  .chips{margin-left:auto;display:grid}
  .chip{grid-area:1/1;justify-self:end;border-radius:999px;padding:1px 9px;font-size:10.5px;font-weight:700;white-space:nowrap}
  .wait{background:var(--wait-bg);color:var(--wait);animation:wait 12s infinite}
  .sent{background:var(--grad);color:#fff;opacity:0;transform:scale(.7);animation:sent 12s infinite}
  .you{display:flex;justify-content:flex-end;opacity:0;transform:translateY(6px);animation:you 12s infinite}
  .you span{background:var(--you);border-radius:16px;padding:5px 12px;font-size:12px}
  .you b{font-weight:700;margin-right:6px;color:var(--muted)}
  .dm{display:flex;align-items:center;gap:8px;margin-top:11px;padding-top:9px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}
  .dm::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--grad);flex:none}
  @keyframes you{0%,22%{opacity:0;transform:translateY(6px)}28%,96%{opacity:1;transform:translateY(0)}100%{opacity:0}}
  @keyframes wait{0%,36%{opacity:1}40%,100%{opacity:0}}
  @keyframes sent{0%,38%{opacity:0;transform:scale(.7)}44%,96%{opacity:1;transform:scale(1)}100%{opacity:0}}
  @keyframes settle{0%,38%{border-style:dashed;border-color:var(--wait)}44%,96%{border-style:solid;border-color:var(--pink)}100%{border-style:dashed;border-color:var(--wait)}}
  @media (prefers-reduced-motion:reduce){.wait{animation:none;opacity:0}.sent,.you{animation:none;opacity:1;transform:none}.draft{animation:none;border-style:solid;border-color:var(--pink)}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="who"><span class="ring" aria-hidden="true"><i></i></span><b>${HANDLE}</b></div><div class="post"><span class="tile" aria-hidden="true">🌸</span><div><p class="cap"><b>${HANDLE}</b>${s.caption}</p><p class="stats"><span class="h">♥</span> ${COUNTS.likes} ${s.likesLabel} · ${COUNTS.comments} ${s.commentsLabel}</p></div></div><div class="thread"><div class="c"><b>${COMMENTER}</b>${s.comment}</div><div class="draft"><div class="dh"><span>${s.draftLabel}</span><span class="chips"><span class="chip wait">${s.waitLabel}</span><span class="chip sent">${s.sentLabel}</span></span></div><p>${s.draft}</p></div><div class="you"><span><b>${s.youLabel}</b>${s.youSay}</span></div></div><div class="dm">${s.dmLine}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const INSTAGRAM_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Instagram Isla — your Instagram, every answer yours to approve",
    tagline: "Posts, reels and stories, plus replies to comments and messages, through Instagram's official API. Nothing is answered without your yes.",
    about:
      "Send me photos or a video and the idea: I write the caption in your account's voice and post it as a photo, a carousel, a reel or a story when you say so. I read new comments and direct messages, draft an answer to each and show you the drafts in chat — nothing goes out until you say yes. Instagram doesn't tell apps when something arrives, so a task can have me check every few hours and bring you what's new with the drafts ready. I report how posts do too: likes and comments, what worked, and an idea for the next one. Everything goes through the official API on your own Meta app, never by driving instagram.com in a browser. Instagram gives apps no way to edit a caption or delete a post, so those stay in the Instagram app.",
    demoTitle: "A comment, a draft, your yes",
    caption: "Spring menu is here 🌸 Which one are you trying first?",
    likesLabel: "likes",
    commentsLabel: "comments",
    comment: "Are you open this Sunday?",
    draftLabel: "Draft reply",
    draft: "We are! 10:00–18:00 this Sunday — see you ☕",
    waitLabel: "Waiting for your OK",
    sentLabel: "Sent",
    youLabel: "You",
    youSay: "Yes, send it.",
    dmLine: "2 messages waiting — drafts ready for you",
    needTitle: "What I need from you",
    needs: [
      "An Instagram professional account (Business or Creator). A personal account switches in the Instagram app, for free.",
      "Your own Meta app (developers.facebook.com, the Instagram use case) with the Instagram permissions turned on. It's free, Meta doesn't charge for posting, and no Facebook Page is needed.",
      "A token generated for your account in the app's dashboard, pasted into the Instagram card on my page — never into a chat message. I keep it fresh while you use me.",
      "To answer messages: “Allow access to messages” turned on in the Instagram app's settings.",
      "Your voice: a few posts you like, words you never use, and the hashtags you want.",
    ],
    askTitle: "Try asking",
    asks: [
      "Post these photos as a carousel about our spring menu",
      "Any new comments or messages? Draft replies",
      "Check comments and messages every morning and send me drafts",
      "How did last week's posts do?",
    ],
  }),
  ja: render({
    headline: "Instagram Isla — Instagram の運用を、返信はすべてあなたの承認で",
    tagline: "Instagram の公式 API で、投稿・リール・ストーリーズ、コメントとメッセージへの返信。あなたの「はい」なしには何も送りません。",
    about:
      "写真や動画とアイデアを送ってください。アカウントの口調でキャプションを書き、写真投稿・カルーセル・リール・ストーリーズとして、あなたの指示で投稿します。新しいコメントとダイレクトメッセージを読み、1 件ずつ返信を下書きしてチャットでお見せします。あなたが「はい」と言うまで、何も送りません。Instagram は何か届いてもアプリに知らせないため、タスクにすれば数時間ごとに私が確認し、新しく届いたものを返信案付きでお届けします。投稿の反応（いいね・コメント）も、うまくいった点と次へのアイデアつきでレポートします。作業はご自身の Meta アプリで公式 API を通してだけ行い、ブラウザで instagram.com を操作することはありません。Instagram はアプリにキャプションの編集や投稿の削除を許していないため、それらは Instagram アプリで行います。",
    demoTitle: "コメント、下書き、あなたの「はい」",
    caption: "春メニューが始まりました 🌸 どれから試しますか？",
    likesLabel: "件のいいね",
    commentsLabel: "件のコメント",
    comment: "今週の日曜は営業していますか？",
    draftLabel: "返信の下書き",
    draft: "営業しています！日曜は 10:00〜18:00 です。お待ちしています ☕",
    waitLabel: "承認待ち",
    sentLabel: "送信済み",
    youLabel: "あなた",
    youSay: "はい、送ってください。",
    dmLine: "メッセージ 2 件が返事待ち — 返信案を用意しました",
    needTitle: "必要なもの",
    needs: [
      "Instagram のプロアカウント（ビジネスまたはクリエイター）。個人アカウントは Instagram アプリで無料で切り替えられます。",
      "ご自身の Meta アプリ（developers.facebook.com、Instagram のユースケース）で、Instagram の権限を有効にしたもの。無料で、投稿に Meta の料金はかからず、Facebook ページも不要です。",
      "アプリのダッシュボードでご自身のアカウント用に発行したトークンを、私のページの Instagram カードに貼り付けること（チャットのメッセージには貼らないでください）。使っている間は私が更新し続けます。",
      "メッセージに返信するには、Instagram アプリの設定で「メッセージへのアクセスを許可」をオンにすること。",
      "アカウントの口調：好きな投稿をいくつか、使わない言葉、使いたいハッシュタグ。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この写真で春メニューのカルーセル投稿をして",
      "新しいコメントやメッセージはある？返信を下書きして",
      "毎朝コメントとメッセージを確認して、返信案を送って",
      "先週の投稿の反応はどうだった？",
    ],
  }),
  "zh-CN": render({
    headline: "Instagram Isla — 运营你的 Instagram，每条回复都由你批准",
    tagline: "通过 Instagram 官方 API 发帖、发 Reels 和快拍，回复评论和私信。没有你的同意，什么都不会发出。",
    about:
      "把照片或视频和想法发给我：我会用账号的语气写好文案，按你的指示发成照片帖、轮播、Reels 或快拍。我会读取新的评论和私信，为每一条起草回复，并在聊天中给你看——在你说同意之前，什么都不会发出。Instagram 不会在有新内容时通知应用，所以可以设一个任务，让我每隔几小时检查一次，把新内容连同回复草稿带给你。我也会汇报帖子表现：点赞和评论、哪些有效，以及下次的想法。一切都通过你自己的 Meta 应用使用官方 API 完成，绝不在浏览器里操作 instagram.com。Instagram 不允许应用编辑文案或删除帖子，这些要在 Instagram 应用里完成。",
    demoTitle: "一条评论、一份草稿、你的同意",
    caption: "春季菜单上线了 🌸 你想先试哪一道？",
    likesLabel: "次赞",
    commentsLabel: "条评论",
    comment: "这周日营业吗？",
    draftLabel: "回复草稿",
    draft: "营业的！周日 10:00–18:00，等你来 ☕",
    waitLabel: "等待你的确认",
    sentLabel: "已发送",
    youLabel: "你",
    youSay: "可以，发吧。",
    dmLine: "2 条私信等待回复——回复草稿已备好",
    needTitle: "需要你提供什么",
    needs: [
      "一个 Instagram 专业账号（商家或创作者）。个人账号可以在 Instagram 应用里免费切换。",
      "你自己的 Meta 应用（developers.facebook.com，Instagram 用例），并开启 Instagram 权限。它是免费的，Meta 不对发帖收费，也不需要 Facebook 主页。",
      "在应用后台为你的账号生成的令牌，粘贴到我页面上的 Instagram 卡片里——绝不要粘贴到聊天消息中。你使用期间我会让它保持有效。",
      "要回复私信：在 Instagram 应用的设置里开启“允许访问消息”。",
      "你的语气：几条你喜欢的帖子、绝不使用的词，以及想用的话题标签。",
    ],
    askTitle: "可以这样问",
    asks: [
      "用这些照片发一组春季菜单的轮播",
      "有新的评论或私信吗？帮我起草回复",
      "每天早上检查评论和私信，把回复草稿发给我",
      "上周的帖子表现如何？",
    ],
  }),
};
