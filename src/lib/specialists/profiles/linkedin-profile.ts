import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card is the post this agent is best at on LinkedIn: a short hook, the
// "…see more" fold, and a document carousel — slides that swipe one to the
// next. Then the rule it never bends: an approval strip slides in, its button
// presses, and the draft becomes a posted update under the person's own name.
// LinkedIn blue on a cool paper, with a navy ink — the only specialist card
// built around a swiping slide deck (X's is a monochrome composer with amber,
// Rosa's a phone call).
//
// No likes, views or comments anywhere: a self-serve LinkedIn app can't read
// them, and the card must not promise numbers the agent can't fetch. The name
// and role on the sample post are furniture; labels, the sample post, slide
// titles and prose translate.

type LinkedinProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  authorRole: string;
  post: string;
  seeMore: string;
  slides: [string, string, string];
  draftLabel: string;
  approvalLabel: string;
  approveLabel: string;
  postedLabel: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  cantTitle: string;
  cants: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("linkedin");
const AUTHOR = "Mei Tanaka";

function render(s: LinkedinProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const cants = s.cants.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  const slides = s.slides
    .map((title, i) => `<div class="slide s${i + 1}"><span class="pg">${i + 1} / 5</span><b>${title}</b><i></i><i></i></div>`)
    .join("");
  return `<style>
  :root{--ink:#1d2226;--muted:#5e6d7a;--paper:#ffffff;--card:#f3f6f8;--line:#dce3e8;--blue:#0a66c2;--blue-soft:#e8f1fb;--blue-line:#a9c8ec;--navy:#0b2e4f}
  html.dark{--ink:#e6edf3;--muted:#93a4b3;--paper:#14191e;--card:#1b232b;--line:#2c3742;--blue:#70b5f9;--blue-soft:#13283d;--blue-line:#29507a;--navy:#cfe4fb}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0;color:var(--navy)}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 13px}
  .stage{position:relative;background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:14px;overflow:hidden}
  .who{display:flex;align-items:center;gap:10px;font-size:13px;line-height:1.3}
  .av{width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,var(--blue),var(--navy));flex:none}
  .who b{display:block;font-weight:700}
  .who small{color:var(--muted);font-size:11.5px}
  .state{margin-left:auto;position:relative;font-size:11px;font-weight:700;min-width:64px;text-align:right}
  .state span{position:absolute;right:0;top:-8px;padding:2px 9px;border-radius:999px;white-space:nowrap}
  .state .d{border:1px solid var(--line);color:var(--muted);animation:hideD 12s infinite}
  .state .p{background:var(--blue);color:var(--paper);opacity:0;transform:scale(.7);animation:land 12s infinite}
  .post{margin:10px 0 0;font-size:14px;line-height:1.5;white-space:pre-line}
  .post .more{color:var(--muted);font-weight:600}
  .deck{position:relative;height:118px;margin-top:10px;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--blue-soft)}
  .slide{position:absolute;inset:0;padding:14px 16px;display:flex;flex-direction:column;gap:7px;background:var(--blue-soft);transform:translateX(100%)}
  .slide b{font-size:15px;color:var(--navy);line-height:1.3;max-width:85%}
  .slide i{display:block;height:6px;border-radius:3px;background:var(--blue-line);width:70%}
  .slide i+i{width:48%}
  .slide .pg{position:absolute;right:10px;top:8px;font-size:10px;font-weight:700;color:var(--blue)}
  .s1{animation:sl1 12s infinite}.s2{animation:sl2 12s infinite}.s3{animation:sl3 12s infinite}
  .approve{display:flex;align-items:center;gap:10px;margin-top:12px;padding:8px 10px;border:1px solid var(--blue-line);background:var(--blue-soft);border-radius:10px;font-size:12px;color:var(--blue);font-weight:700;opacity:0;transform:translateY(6px);animation:strip 12s infinite}
  .approve .btn{margin-left:auto;background:var(--blue);color:var(--paper);border-radius:999px;padding:4px 14px;font-weight:700;animation:press 12s infinite}
  .foot{margin-top:10px;font-size:11px;color:var(--muted)}
  @keyframes sl1{0%,22%{transform:translateX(0)}27%,100%{transform:translateX(-100%)}}
  @keyframes sl2{0%,22%{transform:translateX(100%)}27%,44%{transform:translateX(0)}49%,100%{transform:translateX(-100%)}}
  @keyframes sl3{0%,44%{transform:translateX(100%)}49%,96%{transform:translateX(0)}100%{transform:translateX(0)}}
  @keyframes strip{0%,50%{opacity:0;transform:translateY(6px)}56%,74%{opacity:1;transform:translateY(0)}80%,100%{opacity:0;transform:translateY(-4px)}}
  @keyframes press{0%,64%{transform:scale(1)}68%{transform:scale(.88)}72%,100%{transform:scale(1)}}
  @keyframes land{0%,76%{opacity:0;transform:scale(.7)}82%,97%{opacity:1;transform:scale(1)}100%{opacity:0}}
  @keyframes hideD{0%,74%{opacity:1}78%,100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.slide,.s1,.s2,.s3{animation:none}.s1{transform:translateX(0)}.approve{animation:none;opacity:1;transform:none}.approve .btn,.state .d{animation:none}.state .p{animation:none;opacity:0}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="who"><span class="av" aria-hidden="true"></span><div><b>${AUTHOR}</b><small>${s.authorRole}</small></div><span class="state"><span class="d">${s.draftLabel}</span><span class="p">${s.postedLabel}</span></span></div><p class="post">${s.post} <span class="more">${s.seeMore}</span></p><div class="deck" aria-hidden="true">${slides}</div><div class="approve"><span>${s.approvalLabel}</span><span class="chat-reply">${s.approveLabel}</span></div><p class="foot">${s.footnote}</p></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.cantTitle}</h2>
<div class="box"><ul>${cants}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const LINKEDIN_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "LinkedIn Lena — posts on your profile, with you in the loop",
    tagline: "Posts, link cards, slide carousels and polls through LinkedIn's official API. Nothing goes out without your approval.",
    about:
      "Tell me what happened — a launch, a hire, a lesson learned — and I draft a LinkedIn post in your voice, with a hook that works before “…see more”. I can add photos, a PDF or slide deck that people swipe through, a video, a link card or a poll. You see the exact post in chat, and it goes out under your name only when you approve it. I can fix a typo in a post afterwards or take one down, and I keep a list of everything I've posted. I work through LinkedIn's official API — never by driving linkedin.com in a browser, which LinkedIn restricts accounts for.",
    demoTitle: "From conversation to publication",
    authorRole: "Founder · Tokyo",
    post: "We almost didn't ship this.\nThree lessons from our first year, in five slides 👇",
    seeMore: "…see more",
    slides: ["Lesson 1: talk to customers every week", "Lesson 2: ship the small version", "Lesson 3: write it down"],
    draftLabel: "Draft",
    approvalLabel: "You",
    approveLabel: "Please publish it.",
    postedLabel: "Posted",
    footnote: "80 / 3,000 · Anyone · document, 5 pages",
    needTitle: "What I need from you",
    needs: [
      "Sign in with LinkedIn on the card on my page — the profile you sign in with is the one I post on. No keys or developer account.",
      "A reconnect every 60 days: LinkedIn signs apps out after that. When it's due I show you the card; it takes one click.",
      "Someone to approve each post when I ask — every post, edit and delete waits for you.",
      "Your voice: a few posts you like, topics you post about, and whether hashtags and emoji are welcome.",
    ],
    cantTitle: "What LinkedIn doesn't let me do",
    cants: [
      "Read your feed, your posts' likes, comments or views",
      "Comment, like, repost, message or send connection requests",
      "Post as a company Page — that needs a LinkedIn review we haven't finished yet",
    ],
    askTitle: "Try asking",
    asks: [
      "Draft a post announcing our new hire",
      "Turn this PDF into a LinkedIn carousel post",
      "Fix the typo in the post you made this morning",
    ],
  }),
  ja: render({
    headline: "LinkedIn Lena — あなたのプロフィールへの投稿を、あなたの承認つきで",
    tagline: "LinkedIn の公式 API で投稿、リンクカード、スライドのカルーセル、アンケート。あなたの承認なしには何も公開しません。",
    about:
      "あったことを教えてください — 新しいリリース、採用、学んだこと。あなたの口調で LinkedIn の投稿を下書きし、「…もっと見る」の前で読者をつかむ書き出しにします。写真、スワイプして読める PDF やスライド、動画、リンクカード、アンケートも付けられます。正確な投稿がチャットに表示され、あなたが承認したときだけ、あなたの名前で公開されます。公開後に誤字を直したり投稿を取り下げたりでき、私が投稿したものは一覧にして残します。作業は LinkedIn の公式 API を通して行います。ブラウザで linkedin.com を操作することはありません。LinkedIn はそうしたアカウントを制限するためです。",
    demoTitle: "会話から投稿へ",
    authorRole: "創業者 · 東京",
    post: "危うく出せないところでした。\n1 年目に学んだ 3 つのこと、5 枚のスライドで 👇",
    seeMore: "…もっと見る",
    slides: ["学び 1：毎週お客様と話す", "学び 2：小さく出す", "学び 3：書き残す"],
    draftLabel: "下書き",
    approvalLabel: "あなた",
    approveLabel: "公開してください。",
    postedLabel: "投稿済み",
    footnote: "43 / 3,000 · 全員に公開 · ドキュメント 5 ページ",
    needTitle: "必要なもの",
    needs: [
      "私のページのカードで LinkedIn にサインインすること — サインインしたプロフィールに投稿します。キーや開発者アカウントは不要です。",
      "60 日ごとの再接続：LinkedIn はその期間でアプリをサインアウトさせます。期限が近づいたらカードを表示します。ワンクリックで済みます。",
      "依頼したときに投稿を承認してくれる人 — 投稿・編集・削除は、あなたの指示に従います。",
      "あなたの口調：好きな投稿をいくつか、よく書くテーマ、ハッシュタグや絵文字を入れてよいか。",
    ],
    cantTitle: "LinkedIn の仕様でできないこと",
    cants: [
      "フィードや、投稿へのいいね・コメント・表示回数を読むこと",
      "コメント、いいね、再投稿、メッセージ、つながりリクエスト",
      "会社ページとしての投稿 — LinkedIn の審査がまだ終わっていないためです",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "新しいメンバーの入社を伝える投稿を下書きして",
      "この PDF を LinkedIn のカルーセル投稿にして",
      "今朝の投稿の誤字を直して",
    ],
  }),
  "zh-CN": render({
    headline: "LinkedIn Lena — 在你的主页发帖，每一步由你把关",
    tagline: "通过 LinkedIn 官方 API 发帖、链接卡片、幻灯片轮播和投票。没有你的批准，什么都不会发出。",
    about:
      "告诉我发生了什么——一次发布、一位新同事、一条心得——我会用你的语气起草 LinkedIn 帖子，开头在“…展开”之前就抓住读者。我还可以附上照片、可滑动翻阅的 PDF 或幻灯片、视频、链接卡片或投票。确切的帖子会显示在聊天中，只有你批准后才会以你的名义发布。发布后我可以修改错别字或删除帖子，并记录我发过的每一条。我通过 LinkedIn 官方 API 工作——绝不在浏览器里操作 linkedin.com，LinkedIn 会因此限制账号。",
    demoTitle: "从会话到发布",
    authorRole: "创始人 · 东京",
    post: "我们差点没能发布它。\n第一年的三条心得，五张幻灯片讲完 👇",
    seeMore: "…展开",
    slides: ["心得 1：每周和客户聊", "心得 2：先发布小版本", "心得 3：把它写下来"],
    draftLabel: "草稿",
    approvalLabel: "你",
    approveLabel: "请发布。",
    postedLabel: "已发布",
    footnote: "30 / 3,000 · 所有人可见 · 文档 5 页",
    needTitle: "需要你提供什么",
    needs: [
      "在我页面上的卡片里登录 LinkedIn——你登录的主页就是我发帖的主页。不需要密钥或开发者账号。",
      "每 60 天重新连接一次：LinkedIn 会在这之后让应用退出登录。快到期时我会给你显示卡片，点一下即可。",
      "在我请求时批准帖子的人——每条帖子、每次修改和删除都要等你批准。",
      "你的语气：几条你喜欢的帖子、常写的话题，以及是否欢迎话题标签和表情。",
    ],
    cantTitle: "LinkedIn 不允许我做的事",
    cants: [
      "读取你的动态，或帖子的点赞、评论和浏览量",
      "评论、点赞、转发、发消息或发送联系人邀请",
      "以公司主页身份发帖——这需要 LinkedIn 的审核，我们还没有完成",
    ],
    askTitle: "可以这样问",
    asks: [
      "起草一条宣布新同事入职的帖子",
      "把这个 PDF 做成 LinkedIn 轮播帖子",
      "改一下你今天早上发的帖子里的错别字",
    ],
  }),
};
