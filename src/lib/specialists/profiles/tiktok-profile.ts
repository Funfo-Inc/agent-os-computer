import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card is this agent's job in one loop: a landscape clip the person sent,
// a 9:16 crop window sliding to the subject, the vertical cut with a burned-in
// subtitle, then the part that makes TikTok different from every other
// posting specialist — the standalone form IS TikTok's posting screen, and the
// person picks who can see the post and flips the toggles before Post
// presses. Two tiles close it: the numbers of their public videos, and a
// draft landing in the TikTok inbox. Near-black ink with TikTok's cyan and red
// as a split outline on the phone — the only card built on a two-colour
// offset (YouTube's is red with a comment thread, LinkedIn's a swiping deck,
// X's a monochrome composer).
//
// The sample chooses "Only me": it is what a post made through Agent OS gets
// until TikTok's audit is done, and "watch it yourself first" is a sensible
// first post afterwards too. With "Only me", TikTok turns Duet and Stitch off,
// so only Comments flips on. The counts sit on a separate tile, labelled as
// the person's public videos, so they never read as a result this post is
// promised. Numbers are furniture; labels, caption, subtitle and prose
// translate.

type TiktokProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  clipLabel: string;
  cutLabel: string;
  subtitle: string;
  sheetLabel: string;
  caption: string;
  whoLabel: string;
  /** Everyone, Friends, Only me — the last one is the sample's choice. */
  whoOptions: [string, string, string];
  /** Comments, Duet, Stitch. */
  toggles: [string, string, string];
  hint: string;
  postLabel: string;
  numbersLabel: string;
  inboxLabel: string;
  inboxText: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  cantTitle: string;
  cants: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("tiktok");
const VIEWS = "1,204";
const LIKES = "86";

// The eighth note from `public/logo/tiktok.svg`, in the same three layers.
const NOTE =
  "M-4.1 3.4a2.7 2.1 0 1 1 5.4 0a2.7 2.1 0 1 1-5.4 0zM.1-5.6h1.2c.3 2 1.6 3 3.6 3.4v1.5c-1.5-.3-2.7-.8-3.6-1.7V3.4H.1z";
const APP = `<span class="app" aria-hidden="true"><svg viewBox="-9 -9 18 18"><path d="${NOTE}" fill="#25f4ee" transform="translate(-.6 -.5)"/><path d="${NOTE}" fill="#fe2c55" transform="translate(.6 .5)"/><path d="${NOTE}" fill="#fff"/></svg></span>`;

function render(s: TiktokProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const cants = s.cants.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  const [everyone, friends, onlyMe] = s.whoOptions;
  const [comments, duet, stitch] = s.toggles;
  return `<style>
  :root{--ink:#14161a;--muted:#626a75;--paper:#ffffff;--card:#f3f5f6;--line:#dde2e6;--off:#c5ccd2;--cy:#0b8f8b;--cyb:#25f4ee;--rd:#fe2c55;--wall:#dfe9e8;--table:#c7a98a;--box:#b98b54;--tape:#f3ead6}
  html.dark{--ink:#f1f3f4;--muted:#a2aab4;--paper:#0c0d0f;--card:#17191d;--line:#2b2f36;--off:#4a505a;--cy:#25f4ee;--rd:#ff4d6f;--wall:#34413f;--table:#5b4737;--box:#93703f;--tape:#d8cdb2}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6;background:transparent}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:11px 13px}
  .stage{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:14px;overflow:hidden}
  .grid{display:grid;grid-template-columns:minmax(0,1fr) 98px;gap:16px;align-items:start}
  .lbl{display:block;font-size:10.5px;font-weight:700;color:var(--muted);margin-bottom:5px;letter-spacing:.02em}
  .wide,.tall,.mini{position:relative;overflow:hidden;background:linear-gradient(180deg,var(--wall) 0 60%,var(--table) 60% 100%)}
  .wide{aspect-ratio:16/9;border-radius:8px}
  .parcel{position:absolute;left:44%;bottom:18%;width:20%;height:38%;border-radius:2px;background:linear-gradient(90deg,var(--box) 0 42%,var(--tape) 42% 58%,var(--box) 58% 100%)}
  .crop{position:absolute;top:0;bottom:0;width:31.6%;left:2%;border:2px solid var(--cyb);border-radius:4px;box-shadow:0 0 0 999px rgba(0,0,0,.42);animation:crop 14s infinite}
  .tall{aspect-ratio:9/16;border-radius:12px;border:3px solid var(--ink);box-shadow:-3px -2px 0 var(--cyb),3px 2px 0 var(--rd);opacity:.25;animation:tall 14s infinite}
  .tall .parcel,.mini .parcel{left:19%;width:62%}
  .tall .sub{position:absolute;left:6%;right:6%;bottom:6%;font-size:9px;line-height:1.25;font-weight:800;color:#fff;text-align:center;text-shadow:0 0 2px #000,0 0 2px #000;opacity:0;animation:sub 14s infinite}
  .tall .chip{position:absolute;left:6px;top:6px;font-size:8.5px;font-weight:800;background:rgba(0,0,0,.72);color:#fff;border-radius:4px;padding:0 4px;opacity:0;animation:chip 14s infinite}
  .sheet{margin-top:10px;padding:9px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);font-size:11.5px;line-height:1.4;opacity:0;transform:translateY(6px);animation:sheet 14s infinite}
  .cap{font-weight:700;font-size:12.5px;margin-bottom:7px}
  .who,.opts,.tg,.go{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
  .who .k{color:var(--muted);font-weight:700}
  .opts{gap:4px}
  .opts i{font-style:normal;border:1px solid var(--line);border-radius:999px;padding:0 7px;color:var(--muted);white-space:nowrap}
  .opts .on{animation:pick 14s infinite}
  .tg{margin-top:7px;gap:4px 10px}
  .t{display:inline-flex;align-items:center;gap:5px;color:var(--muted);white-space:nowrap}
  .t b{position:relative;width:22px;height:12px;border-radius:999px;background:var(--off)}
  .t b::after{content:"";position:absolute;left:2px;top:2px;width:8px;height:8px;border-radius:50%;background:var(--paper)}
  .t.on b{animation:track 14s infinite}
  .t.on b::after{animation:knob 14s infinite}
  .go{margin-top:8px;justify-content:space-between;color:var(--muted);font-size:10.5px}
  .btn{background:var(--rd);color:#fff;border-radius:999px;padding:3px 14px;font-weight:700;font-size:12px;animation:press 14s infinite}
  .duo{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
  .tile{flex:1 1 130px;display:flex;align-items:center;gap:9px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--card);font-size:11.5px;line-height:1.4;opacity:0}
  .tile .lbl{margin-bottom:1px}
  .nums{animation:nums 14s infinite}
  .inbox{animation:inbox 14s infinite}
  .mini{flex:none;width:22px;aspect-ratio:9/16;border-radius:4px;border:1.5px solid var(--ink)}
  .n b{font-weight:700;margin-right:10px;white-space:nowrap}
  .app{position:relative;flex:none;width:26px;height:26px;border-radius:7px;background:#000}
  .app svg{width:100%;height:100%;display:block}
  .app::after{content:"";position:absolute;right:-3px;top:-3px;width:9px;height:9px;border-radius:50%;background:var(--rd);border:2px solid var(--card)}
  .foot{margin-top:10px;font-size:11px;color:var(--muted)}
  @keyframes crop{0%,5%{left:2%}20%,100%{left:38%}}
  @keyframes tall{0%,20%{opacity:.25}27%,100%{opacity:1}}
  @keyframes sub{0%,29%{opacity:0;transform:translateY(4px)}34%,100%{opacity:1;transform:none}}
  @keyframes sheet{0%,37%{opacity:0;transform:translateY(6px)}42%,100%{opacity:1;transform:none}}
  @keyframes pick{0%,47%{background:transparent;color:var(--muted);border-color:var(--line)}51%,100%{background:var(--ink);color:var(--paper);border-color:var(--ink)}}
  @keyframes track{0%,56%{background:var(--off)}59%,100%{background:var(--cy)}}
  @keyframes knob{0%,56%{transform:none}59%,100%{transform:translateX(10px)}}
  @keyframes press{0%,65%{transform:scale(1)}68%{transform:scale(.88)}71%,100%{transform:scale(1)}}
  @keyframes chip{0%,71%{opacity:0;transform:scale(.6)}75%,100%{opacity:1;transform:none}}
  @keyframes nums{0%,79%{opacity:0;transform:translateY(4px)}84%,100%{opacity:1;transform:none}}
  @keyframes inbox{0%,87%{opacity:0;transform:translateX(10px)}92%,100%{opacity:1;transform:none}}
  @media (prefers-reduced-motion:reduce){.crop,.tall,.tall .sub,.tall .chip,.sheet,.opts .on,.t.on b,.t.on b::after,.btn,.tile{animation:none}.crop{left:38%}.tall,.tall .sub,.tall .chip,.tile{opacity:1}.sheet{opacity:1;transform:none}.opts .on{background:var(--ink);color:var(--paper);border-color:var(--ink)}.t.on b{background:var(--cy)}.t.on b::after{transform:translateX(10px)}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="grid"><div><span class="lbl">${s.clipLabel}</span><div class="wide" aria-hidden="true"><span class="parcel"></span><span class="crop"></span></div><div class="sheet"><span class="lbl">${s.sheetLabel}</span><p class="cap">${s.caption}</p><div class="who"><span class="k">${s.whoLabel}</span><span class="opts"><i>${everyone}</i><i>${friends}</i><i class="on">${onlyMe}</i></span></div><div class="tg"><span class="t on">${comments}<b></b></span><span class="t">${duet}<b></b></span><span class="t">${stitch}<b></b></span></div><div class="go"><span>${s.hint}</span><span class="btn">${s.postLabel}</span></div></div></div><div><span class="lbl">${s.cutLabel}</span><div class="tall" aria-hidden="true"><span class="chip">${onlyMe}</span><span class="parcel"></span><span class="sub">${s.subtitle}</span></div></div></div><div class="duo"><div class="tile nums"><span class="mini" aria-hidden="true"><span class="parcel"></span></span><div><span class="lbl">${s.numbersLabel}</span><p class="n"><b>▶ ${VIEWS}</b><b>♥ ${LIKES}</b></p></div></div><div class="tile inbox">${APP}<div><span class="lbl">${s.inboxLabel}</span><p>${s.inboxText}</p></div></div></div><p class="foot">${s.footnote}</p></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.cantTitle}</h2>
<div class="box"><ul>${cants}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const TIKTOK_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "TikTok Tia — posts your videos, when you say so",
    tagline: "Vertical cuts, subtitles and captions, posted through TikTok's official API. Nothing is sent without your approval.",
    about:
      "Send me your clips and tell me what the video is for and who it's for. I trim them, crop them to vertical, add subtitles, and write the caption with a few hashtags. You watch the finished video first. Then I either post it — I return a link to a separate posting form, where you choose who can see it and whether to allow comments, Duet and Stitch — or send it to your TikTok inbox as a draft, so you can add a sound and finish it in the app. Nothing reaches TikTok before you approve. I also report the views, likes, comments and shares of your public videos. I work through TikTok's official API, on your own footage — I don't generate AI video.",
    demoTitle: "From your clip to TikTok, approved by you",
    clipLabel: "Your clip · landscape",
    cutLabel: "Vertical · 0:20",
    subtitle: "Fold, tuck, tape.",
    sheetLabel: "Approval · TikTok's posting screen",
    caption: "How we pack an order in 20 seconds #smallbusiness",
    whoLabel: "Who can see this",
    whoOptions: ["Everyone", "Friends", "Only me"],
    toggles: ["Comments", "Duet", "Stitch"],
    hint: "You pick these, not me",
    postLabel: "Post",
    numbersLabel: "Your public videos",
    inboxLabel: "TikTok inbox",
    inboxText: "Draft ready. Add a sound and post it in the app.",
    footnote: "Only me first · Comments on · No AI label",
    needTitle: "What I need from you",
    needs: [
      "Sign in with TikTok on the card on my page — no keys or developer account. One TikTok account per agent.",
      "Your clips: send them in chat. I edit copies and never touch the originals.",
      "One answer for every video: does it show realistic AI-made or AI-altered content? TikTok labels it if so.",
      "Your choices on the posting form: who can see the post, comments, Duet and Stitch, and whether it promotes a brand. Only you can pick them — I can't set them for you.",
    ],
    cantTitle: "What I can't do on TikTok",
    cants: [
      "Read, answer or moderate comments, or read or send messages",
      "Edit or delete a video once it's posted, post photo carousels, or add TikTok sounds (with a draft, you add the sound in the app)",
      "Schedule a post inside TikTok — for a set time I prepare it in a task, and you still approve it then",
      "Until TikTok finishes its audit of Agent OS: a post made here is visible only to you (\"Only me\"), and your account has to be private when it's posted. A draft has no such limit — you finish it in the TikTok app with any visibility.",
    ],
    askTitle: "Try asking",
    asks: [
      "Cut this clip to vertical and add subtitles",
      "Send this to my TikTok inbox as a draft",
      "How did my last five videos do?",
    ],
  }),
  ja: render({
    headline: "TikTok Tia — あなたの動画を、あなたの承認で投稿",
    tagline: "縦型へのカット、字幕、キャプションを仕上げ、TikTok の公式 API で投稿。あなたの承認なしには何も送りません。",
    about:
      "撮った動画を送って、何のための動画で、誰に見てほしいかを教えてください。カットし、縦型に切り抜き、字幕を付け、キャプションとハッシュタグを書きます。まず仕上がった動画を見てもらいます。そのうえで投稿するか（投稿フォームは TikTok の投稿画面そのもので、公開範囲、コメント・デュエット・Stitch を許可するかはあなたが選びます）、TikTok の受信トレイに下書きとして送り、アプリで楽曲を付けて仕上げてもらいます。あなたが承認するまで、TikTok には何も送りません。公開中の動画の視聴回数・いいね・コメント・シェアの数もお伝えします。作業は TikTok の公式 API を通して、あなた自身の映像に対して行います。AI で動画を生成することはありません。",
    demoTitle: "撮った動画から TikTok へ、あなたの承認で",
    clipLabel: "撮った動画 · 横型",
    cutLabel: "縦型 · 0:20",
    subtitle: "たたんで、入れて、テープ。",
    sheetLabel: "承認 · TikTok の投稿画面",
    caption: "注文を 20 秒で梱包する方法 #小さなお店",
    whoLabel: "公開範囲",
    whoOptions: ["誰でも", "友達", "自分のみ"],
    toggles: ["コメント", "デュエット", "Stitch"],
    hint: "選ぶのはあなたです",
    postLabel: "投稿",
    numbersLabel: "公開中の動画",
    inboxLabel: "TikTok の受信トレイ",
    inboxText: "下書きが届きました。アプリで楽曲を付けて投稿できます。",
    footnote: "まず「自分のみ」 · コメント許可 · AI ラベルなし",
    needTitle: "必要なもの",
    needs: [
      "私のページのカードで TikTok にサインインすること — キーや開発者アカウントは不要です。エージェント 1 体につき TikTok アカウント 1 つです。",
      "動画素材：チャットで送ってください。編集はコピーに対して行い、元のファイルには手を付けません。",
      "動画ごとに 1 つの答え：AI で作成・改変した、本物のように見える内容を含みますか？ 含む場合は TikTok がラベルを付けます。",
      "投稿フォームでのあなたの選択：公開範囲、コメント、デュエット、Stitch、そしてブランドの宣伝かどうか。選べるのはあなただけで、私が代わりに設定することはできません。",
    ],
    cantTitle: "TikTok で私にできないこと",
    cants: [
      "コメントを読む・返信する・管理すること、メッセージを読む・送ること",
      "投稿後の動画の編集や削除、写真のカルーセル投稿、TikTok の楽曲の追加（下書きなら、アプリで楽曲を付けられます）",
      "TikTok 側での予約投稿 — 決まった時刻に投稿するにはタスクで準備し、承認はその時刻にお願いします",
      "TikTok による Agent OS の審査が終わるまで：ここからの投稿はあなただけに表示され（「自分のみ」）、投稿の時点でアカウントが非公開である必要があります。下書きにはこの制限がなく、TikTok アプリで好きな公開範囲を選んで仕上げられます。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この動画を縦型にカットして字幕を付けて",
      "これを下書きとして TikTok の受信トレイに送って",
      "直近 5 本の動画の成績は？",
    ],
  }),
  "zh-CN": render({
    headline: "TikTok Tia — 帮你发布视频，每一条都由你点头",
    tagline: "剪成竖屏、加字幕、写文案，通过 TikTok 官方 API 发布。没有你的批准，什么都不会发出。",
    about:
      "把你拍的片段发给我，再告诉我这个视频是做什么用的、给谁看的。我会剪辑、裁成竖屏、加上字幕，并写好文案和几个话题标签。你先看成品。之后要么直接发布——发布表单就是 TikTok 自己的发布界面，谁可以观看、是否允许评论、合拍和拼接都由你选择——要么作为草稿发到你的 TikTok 收件箱，由你在应用里配上音乐并完成发布。在你批准之前，不会向 TikTok 发送任何内容。我还会汇报你公开视频的播放、点赞、评论和分享数。我通过 TikTok 官方 API 工作，只处理你自己的素材——不生成 AI 视频。",
    demoTitle: "从你的片段到 TikTok，由你批准",
    clipLabel: "你的片段 · 横屏",
    cutLabel: "竖屏 · 0:20",
    subtitle: "折好、装入、封箱。",
    sheetLabel: "批准 · TikTok 的发布界面",
    caption: "20 秒打包一份订单 #小店日常",
    whoLabel: "谁可以观看",
    whoOptions: ["所有人", "好友", "仅自己可见"],
    toggles: ["评论", "合拍", "拼接"],
    hint: "这些由你来选",
    postLabel: "发布",
    numbersLabel: "你的公开视频",
    inboxLabel: "TikTok 收件箱",
    inboxText: "草稿已送达。在应用里配上音乐再发布。",
    footnote: "先设为仅自己可见 · 允许评论 · 无 AI 标注",
    needTitle: "需要你提供什么",
    needs: [
      "在我页面上的卡片里用 TikTok 登录——不需要密钥或开发者账号。每个智能体连接一个 TikTok 账号。",
      "你的素材：在聊天里发给我。我只编辑副本，绝不改动原文件。",
      "每个视频都要回答一个问题：是否包含用 AI 生成或修改、看起来很真实的内容？如果有，TikTok 会加上标注。",
      "你在发布表单上的选择：谁可以观看、评论、合拍、拼接，以及是否在推广品牌。这些只能由你来选，我无法代为设置。",
    ],
    cantTitle: "我在 TikTok 上做不到的事",
    cants: [
      "阅读、回复或管理评论，以及阅读或发送私信",
      "在视频发布后编辑或删除它、发布图集，或添加 TikTok 音乐（发成草稿后，你可以在应用里配上音乐）",
      "在 TikTok 里定时发布——要在指定时间发布，我会用任务到时准备好，届时仍需你批准",
      "在 TikTok 完成对 Agent OS 的审核之前：从这里发布的帖子只有你自己能看到（“仅自己可见”），而且发布时你的账号必须是私密账号。草稿没有这个限制——你在 TikTok 应用里完成发布时，可以选择任何可见范围。",
    ],
    askTitle: "可以这样问",
    asks: [
      "把这个片段裁成竖屏并加上字幕",
      "把这个视频作为草稿发到我的 TikTok 收件箱",
      "我最近 5 个视频表现怎么样？",
    ],
  }),
};
