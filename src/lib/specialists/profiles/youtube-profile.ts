import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card is this agent's whole job in one loop: a landscape clip the person
// sent, a 9:16 crop window sliding to the subject, the vertical Short with a
// burned-in subtitle, then the rule it never bends — an approval strip whose
// Upload button presses — and finally a comment on the live Short answered as
// the channel. YouTube red on a warm off-white with charcoal ink (near-black
// in dark mode, like YouTube's own) — the only card built around a crop window
// and a phone frame (LinkedIn's is a swiping slide deck, X's a monochrome
// composer, Demo Mia's a recording light).
//
// No view counts or subscriber numbers on the sample: the card shows what the
// agent does, not results it can't promise. The commenter's name is furniture;
// labels, the sample title, subtitle, comment, reply and prose translate.

type YoutubeProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  demoTitle: string;
  clipLabel: string;
  shortLabel: string;
  subtitle: string;
  videoTitle: string;
  approvalLabel: string;
  approveLabel: string;
  liveLabel: string;
  comment: string;
  reply: string;
  channel: string;
  footnote: string;
  needTitle: string;
  needs: string[];
  cantTitle: string;
  cants: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("youtube");
const COMMENTER = "Ken";

function render(s: YoutubeProfileStrings): string {
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const cants = s.cants.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#0f0f0f;--muted:#606060;--paper:#ffffff;--card:#f7f5f2;--line:#e5e0da;--red:#e00000;--red-soft:#fdecec;--red-line:#f3b4b4;--film:#2a2623;--film-2:#4a423c;--sky:#f0c9a0}
  html.dark{--ink:#f1f1f1;--muted:#aaaaaa;--paper:#0f0f0f;--card:#1a1a1a;--line:#303030;--red:#ff4e45;--red-soft:#2a1514;--red-line:#6b2b28;--film:#272727;--film-2:#3d3d3d;--sky:#8a6a4c}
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
  .row{display:flex;align-items:flex-end;gap:14px}
  .lbl{display:block;font-size:10.5px;font-weight:700;color:var(--muted);margin-bottom:5px;letter-spacing:.02em}
  .clip{flex:1;min-width:0}
  .wide{position:relative;aspect-ratio:16/9;border-radius:8px;overflow:hidden;background:linear-gradient(180deg,var(--sky) 0 46%,var(--film-2) 46% 100%)}
  .wide .sun{position:absolute;left:58%;top:16%;width:16%;aspect-ratio:1;border-radius:50%;background:#fff3;}
  .wide .pot{position:absolute;left:46%;bottom:14%;width:18%;height:30%;border-radius:4px 4px 10px 10px;background:var(--film)}
  .wide .steam{position:absolute;left:52%;bottom:46%;width:6%;height:16%;border-radius:999px;background:#fff6;animation:steam 3s ease-in-out infinite}
  .crop{position:absolute;top:0;bottom:0;width:31.6%;left:2%;border:2px solid var(--red);border-radius:4px;box-shadow:0 0 0 999px rgba(0,0,0,.42);animation:crop 12s infinite}
  .arrow{flex:none;align-self:center;color:var(--red);font-weight:800;font-size:18px;margin-bottom:8px}
  .phone{flex:none;width:96px}
  .tall{position:relative;aspect-ratio:9/16;border-radius:12px;overflow:hidden;border:3px solid var(--ink);background:linear-gradient(180deg,var(--sky) 0 46%,var(--film-2) 46% 100%);opacity:.25;animation:tall 12s infinite}
  .tall .pot{position:absolute;left:22%;bottom:16%;width:56%;height:26%;border-radius:4px 4px 12px 12px;background:var(--film)}
  .tall .steam{position:absolute;left:44%;bottom:43%;width:14%;height:14%;border-radius:999px;background:#fff6;animation:steam 3s ease-in-out infinite}
  .tall .sub{position:absolute;left:6%;right:6%;bottom:6%;font-size:9px;line-height:1.25;font-weight:800;color:#fff;text-align:center;text-shadow:0 0 2px #000,0 0 2px #000;opacity:0;animation:sub 12s infinite}
  .tall .chip{position:absolute;left:6px;top:6px;font-size:8.5px;font-weight:800;background:var(--red);color:#fff;border-radius:4px;padding:0 4px;opacity:0;animation:chip 12s infinite}
  .vtitle{margin-top:10px;font-weight:700;font-size:14px;line-height:1.35}
  .approve{display:flex;align-items:center;gap:10px;margin-top:10px;padding:8px 10px;border:1px solid var(--red-line);background:var(--red-soft);border-radius:10px;font-size:12px;color:var(--red);font-weight:700;opacity:0;transform:translateY(6px);animation:strip 12s infinite}
  .approve .btn{margin-left:auto;background:var(--red);color:#fff;border-radius:999px;padding:4px 14px;font-weight:700;animation:press 12s infinite}
  .thread{margin-top:10px;font-size:12.5px;line-height:1.45;opacity:0;animation:thread 12s infinite}
  .c{display:flex;gap:8px;align-items:flex-start}
  .c+.c{margin:6px 0 0 30px;opacity:0;animation:reply 12s infinite}
  .face{width:22px;height:22px;border-radius:50%;flex:none;background:var(--line)}
  .c+.c .face{background:var(--red)}
  .c b{font-weight:700;margin-right:6px}
  .foot{margin-top:10px;font-size:11px;color:var(--muted)}
  @keyframes crop{0%,6%{left:2%}24%,100%{left:40%}}
  @keyframes tall{0%,24%{opacity:.25}32%,100%{opacity:1}}
  @keyframes sub{0%,34%{opacity:0;transform:translateY(4px)}40%,100%{opacity:1;transform:none}}
  @keyframes strip{0%,42%{opacity:0;transform:translateY(6px)}48%,100%{opacity:1;transform:none}}
  @keyframes press{0%,56%{transform:scale(1)}60%{transform:scale(.88)}64%,100%{transform:scale(1)}}
  @keyframes chip{0%,64%{opacity:0;transform:scale(.6)}70%,100%{opacity:1;transform:none}}
  @keyframes thread{0%,72%{opacity:0;transform:translateY(4px)}78%,100%{opacity:1;transform:none}}
  @keyframes reply{0%,84%{opacity:0;transform:translateY(4px)}90%,100%{opacity:1;transform:none}}
  @keyframes steam{0%,100%{transform:translateY(0);opacity:.5}50%{transform:translateY(-18%);opacity:.9}}
  @media (prefers-reduced-motion:reduce){.crop,.tall,.tall .sub,.tall .chip,.approve,.approve .btn,.thread,.c+.c,.steam{animation:none}.crop{left:40%}.tall,.tall .sub,.tall .chip,.thread,.c+.c{opacity:1}.approve{opacity:1;transform:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.demoTitle}</h2>
<div class="stage"><div class="row"><div class="clip"><span class="lbl">${s.clipLabel}</span><div class="wide" aria-hidden="true"><span class="sun"></span><span class="pot"></span><span class="steam"></span><span class="crop"></span></div></div><span class="arrow" aria-hidden="true">→</span><div class="phone"><span class="lbl">${s.shortLabel}</span><div class="tall" aria-hidden="true"><span class="chip">${s.liveLabel}</span><span class="pot"></span><span class="steam"></span><span class="sub">${s.subtitle}</span></div></div></div><p class="vtitle">${s.videoTitle}</p><div class="approve"><span>${s.approvalLabel}</span><span class="chat-reply">${s.approveLabel}</span></div><div class="thread"><div class="c"><span class="face" aria-hidden="true"></span><p><b>${COMMENTER}</b>${s.comment}</p></div><div class="c"><span class="face" aria-hidden="true"></span><p><b>${s.channel}</b>${s.reply}</p></div></div><p class="foot">${s.footnote}</p></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.cantTitle}</h2>
<div class="box"><ul>${cants}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const YOUTUBE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "YouTube Yara — runs your channel, with you in the loop",
    tagline: "Uploads, Shorts, comments and numbers through YouTube's official API. Nothing goes live without your approval.",
    about:
      "Send me your clips and tell me what the video is about. I trim them, crop them to vertical for Shorts, add subtitles, and write the title, description and tags. You see exactly what will be published in chat, and it goes up only when you approve — now, unlisted for you to watch first, or scheduled for later. After that I answer comments as your channel (each reply approved too), tidy up spam, and tell you how your videos are doing. I work through YouTube's official API — never by driving YouTube Studio in a browser.",
    demoTitle: "From your clip to a Short",
    clipLabel: "Your clip · landscape",
    shortLabel: "Short · 0:38",
    subtitle: "First, soak the kombu",
    videoTitle: "Dashi in 40 seconds",
    approvalLabel: "You",
    approveLabel: "Please publish it.",
    liveLabel: "Short",
    comment: "Recipe please!",
    reply: "It's in the description — enjoy!",
    channel: "Your channel",
    footnote: "Unlisted first · Not made for kids · No AI label",
    needTitle: "What I need from you",
    needs: [
      "Sign in with Google on the card on my page and pick your channel — no keys or developer account.",
      "Your clips: send them in chat. I edit copies and never touch the originals.",
      "Two answers YouTube requires for every video: is it made for kids, and does it show realistic AI-made or altered scenes?",
      "Someone to approve each upload, edit and reply when I ask.",
    ],
    cantTitle: "What YouTube doesn't let me do",
    cants: [
      "Community posts",
      "End screens, cards, Shorts sounds and remixes",
      "Monetization, channel settings and live streams",
    ],
    askTitle: "Try asking",
    asks: [
      "Turn this clip into a Short with subtitles",
      "Schedule this video for Friday at 6 pm",
      "Which comments haven't we answered yet?",
    ],
  }),
  ja: render({
    headline: "YouTube Yara — あなたのチャンネルを、あなたの承認つきで運営",
    tagline: "YouTube の公式 API でアップロード、ショート、コメント、数値の確認。あなたの承認なしには何も公開しません。",
    about:
      "撮った動画を送って、どんな動画か教えてください。カットし、ショート用に縦型に切り抜き、字幕を付け、タイトル・説明・タグを書きます。公開される内容がそのままチャットに表示され、あなたが承認したときだけアップロードします。すぐに公開することも、まず限定公開であなたに見てもらうことも、予約して後で公開することもできます。公開後は、チャンネルとしてコメントに返信し（返信も一件ずつ承認）、スパムを片付け、動画の成績をお伝えします。作業は YouTube の公式 API を通して行い、ブラウザで YouTube Studio を操作することはありません。",
    demoTitle: "撮った動画からショートへ",
    clipLabel: "撮った動画 · 横型",
    shortLabel: "ショート · 0:38",
    subtitle: "まず昆布を水に浸します",
    videoTitle: "40 秒でわかる だしの取り方",
    approvalLabel: "あなた",
    approveLabel: "公開してください。",
    liveLabel: "ショート",
    comment: "レシピを教えてください！",
    reply: "説明欄に載せています。ぜひどうぞ！",
    channel: "あなたのチャンネル",
    footnote: "まず限定公開 · 子ども向けではない · AI ラベルなし",
    needTitle: "必要なもの",
    needs: [
      "私のページのカードで Google にサインインし、チャンネルを選ぶこと — キーや開発者アカウントは不要です。",
      "動画素材：チャットで送ってください。編集はコピーに対して行い、元のファイルには手を付けません。",
      "YouTube がすべての動画に求める 2 つの答え：子ども向けか、そして AI で作成・改変したリアルな場面を含むか。",
      "依頼したときに、アップロード・編集・返信を承認してくれる人。",
    ],
    cantTitle: "YouTube の仕様でできないこと",
    cants: [
      "コミュニティ投稿",
      "終了画面、カード、ショートのサウンドやリミックス",
      "収益化、チャンネル設定、ライブ配信",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "この動画を字幕付きのショートにして",
      "この動画を金曜の 18 時に公開予約して",
      "まだ返信していないコメントはどれ？",
    ],
  }),
  "zh-CN": render({
    headline: "YouTube Yara — 帮你运营频道，每一步由你把关",
    tagline: "通过 YouTube 官方 API 上传视频和 Shorts、回复评论、查看数据。没有你的批准，什么都不会发布。",
    about:
      "把你拍的片段发给我，再告诉我视频讲什么。我会剪辑、裁成竖屏用于 Shorts、加上字幕，并写好标题、说明和标签。将要发布的内容会原样显示在聊天中，只有你批准后才会上传——可以立即公开，也可以先设为不公开让你先看，或定时发布。之后我会以频道身份回复评论（每条回复也要你批准）、清理垃圾评论，并告诉你视频表现如何。我通过 YouTube 官方 API 工作——绝不在浏览器里操作 YouTube 工作室。",
    demoTitle: "从你的片段到 Shorts",
    clipLabel: "你的片段 · 横屏",
    shortLabel: "Shorts · 0:38",
    subtitle: "先把昆布泡在水里",
    videoTitle: "40 秒学会熬高汤",
    approvalLabel: "你",
    approveLabel: "请发布。",
    liveLabel: "Shorts",
    comment: "求菜谱！",
    reply: "在说明里哦，欢迎试试！",
    channel: "你的频道",
    footnote: "先设为不公开 · 不是面向儿童 · 无 AI 标注",
    needTitle: "需要你提供什么",
    needs: [
      "在我页面上的卡片里用 Google 登录并选择频道——不需要密钥或开发者账号。",
      "你的素材：在聊天里发给我。我只编辑副本，绝不改动原文件。",
      "YouTube 对每个视频都要求的两个答案：是否面向儿童，以及是否包含用 AI 生成或修改、看起来很真实的画面。",
      "在我请求时批准每次上传、编辑和回复的人。",
    ],
    cantTitle: "YouTube 不允许我做的事",
    cants: [
      "社区帖子",
      "片尾画面、信息卡、Shorts 音乐和混剪",
      "获利、频道设置和直播",
    ],
    askTitle: "可以这样问",
    asks: [
      "把这个片段做成带字幕的 Shorts",
      "把这个视频定在周五晚上 6 点发布",
      "还有哪些评论我们没回复？",
    ],
  }),
};
