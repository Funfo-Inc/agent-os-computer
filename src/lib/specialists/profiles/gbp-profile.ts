import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Reviews are the material: the centerpiece is an actual review card — avatar,
// five stars filling one by one (the only animation), the customer's words —
// with the drafted reply indented beneath it wearing an "awaiting your
// approval" chip. Star-gold on warm neutral; the flow is shown, not diagrammed.

type GbpProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  avatarInitial: string;
  reviewer: string;
  timeAgo: string;
  reviewText: string;
  draftLabel: string;
  replyText: string;
  approvalChip: string;
  scopeNote: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const STAR =
  '<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.2l7.1-.6z"/></svg>';

const MARK = specialistMarkSvg("reviews");

function render(s: GbpProfileStrings): string {
  const stars = [0, 1, 2, 3, 4]
    .map((i) => STAR.replace('class="star"', `class="star" style="--d:${(i * 0.25).toFixed(2)}s"`))
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#23201a;--muted:#6f6a5c;--paper:#ffffff;--card:#f6f2e7;--edge:#2a2415;--line:#e0d9c4;--gold:#f2b202;--gold-soft:#fbeec7}
  html.dark{--ink:#f4f0e4;--muted:#b3ac99;--paper:#26231c;--card:#201d16;--edge:#a99e83;--line:#3b3527;--gold:#ffcb2e;--gold-soft:#3a3111}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .review{margin-top:16px;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
  .rhead{display:flex;align-items:center;gap:10px}
  .avatar{width:30px;height:30px;flex:none;display:flex;align-items:center;justify-content:center;background:var(--gold-soft);border-radius:50%;font-weight:800;font-size:13px}
  .rmeta b{display:block;font-size:13px}
  .ago{font-size:11px;color:var(--muted)}
  .stars{display:flex;gap:3px;margin:8px 0 6px}
  .star{width:16px;height:16px;fill:var(--gold);opacity:.15;animation:pop 4.2s steps(1,end) infinite;animation-delay:var(--d)}
  .rtext{font-size:13px}
  .reply{margin:12px 0 0 22px;background:var(--card);border:1px solid var(--line);border-left:6px solid var(--gold);border-radius:14px;padding:8px 12px}
  .rl{font-size:10px;font-weight:800;letter-spacing:.1em;color:var(--muted);text-transform:uppercase}
  .reply p{font-size:13px;margin:3px 0 0}
  .chip-wait{display:inline-block;margin-top:7px;background:var(--gold);border-radius:999px;padding:2px 10px;font-size:11px;font-weight:700;color:#23201a}
  .scope{margin-top:12px;font-size:12px;color:var(--muted)}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--gold-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes pop{0%{opacity:.15}10%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.star{animation:none;opacity:1}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="review">
  <div class="rhead">
    <div class="avatar">${s.avatarInitial}</div>
    <div class="rmeta"><b>${s.reviewer}</b><span class="ago">${s.timeAgo}</span></div>
  </div>
  <div class="stars">${stars}</div>
  <div class="rtext">${s.reviewText}</div>
  <div class="reply">
    <span class="rl">${s.draftLabel}</span>
    <p>${s.replyText}</p>
    <span class="chip-wait">${s.approvalChip}</span>
  </div>
</div>
<p class="scope">${s.scopeNote}</p>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const GBP_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Google Business Profile Ray — your Google listing, looked after",
    tagline:
      "Answers reviews, posts updates and keeps your listing right — with your approval before anything goes public.",
    about:
      "I run this business's Google Business Profile: reading reviews and replying, posting updates, events and offers, adding photos, keeping the hours, phone, website and description right, and telling you how people find you on Google Search and Maps. Everything I publish is public under the business's name, so you see the draft first.",
    avatarInitial: "S",
    reviewer: "S. Miller",
    timeAgo: "2 days ago",
    reviewText: "Great service — quick and friendly!",
    draftLabel: "Draft reply",
    replyText: "Thank you for visiting us! We look forward to serving you again.",
    approvalChip: "awaiting your approval",
    scopeNote:
      "What I can't do: questions and answers on the profile, which Google no longer opens to apps.",
    needTitle: "What I need from you",
    needs: [
      "A one-time sign-in from a Google account that owns or manages the business, on a card in this chat. The connection is mine, so everyone who can chat with me works with that business.",
      "Your OK before anything goes public (unless you tell me exactly what to publish).",
    ],
    askTitle: "Try asking",
    asks: [
      "How many people found us on Google last month, and what did they search for?",
      "Which reviews haven't I replied to yet?",
      "Post that we're closed on December 31 and set our holiday hours.",
    ],
  }),
  ja: render({
    headline: "Google ビジネスプロフィール Ray — Google の店舗情報をおまかせ",
    tagline: "クチコミへの返信、投稿、店舗情報の更新を、公開前にあなたの承認を得て行います。",
    about:
      "この事業の Google ビジネスプロフィールを運用します。クチコミを読んで返信し、最新情報・イベント・特典を投稿し、写真を追加し、営業時間・電話番号・ウェブサイト・説明を正しく保ち、Google 検索とマップでどう見つけられているかをお伝えします。公開する内容はすべて事業の名義で公開されるため、必ず先に下書きをお見せします。",
    avatarInitial: "佐",
    reviewer: "佐藤様",
    timeAgo: "2日前",
    reviewText: "とても丁寧で気持ちのよい対応でした！",
    draftLabel: "返信の下書き",
    replyText: "ご来店ありがとうございます！またのお越しを心よりお待ちしております。",
    approvalChip: "承認待ち",
    scopeNote:
      "できないこと：プロフィールの質問と回答。Google がアプリに開放しなくなりました。",
    needTitle: "必要なもの",
    needs: [
      "事業のオーナーまたは管理者の Google アカウントで、このチャットのカードから一度だけサインイン。接続は私のものなので、私とチャットできる人は全員その事業を扱えます。",
      "公開前のあなたの承認（公開する内容を正確に指示された場合を除く）。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "先月 Google で何人に見つけてもらえた？どんな言葉で検索された？",
      "まだ返信していないクチコミはどれ？",
      "12月31日は休業と投稿して、年末の営業時間も設定して。",
    ],
  }),
  "zh-CN": render({
    headline: "Google 商家资料 Ray — 帮你打理 Google 上的商家信息",
    tagline: "回复评价、发布动态、保持商家信息准确——任何内容公开前都先经你批准。",
    about:
      "我运营本商家的 Google 商家资料：阅读并回复评价，发布动态、活动和优惠，添加照片，保持营业时间、电话、网站和简介准确，并告诉你人们如何在 Google 搜索和地图上找到你。我发布的一切都以商家名义公开，所以你都会先看到草稿。",
    avatarInitial: "李",
    reviewer: "李女士",
    timeAgo: "2天前",
    reviewText: "服务很棒，又快又亲切！",
    draftLabel: "回复草稿",
    replyText: "感谢光临！期待再次为您服务。",
    approvalChip: "等待你的批准",
    scopeNote:
      "我做不到的：商家资料上的问答，Google 已不再向应用开放。",
    needTitle: "需要你提供什么",
    needs: [
      "用拥有或管理该商家的 Google 账号，在本对话的卡片上登录一次。连接属于我，所有能和我聊天的人都能处理这家商家。",
      "任何内容公开前的确认（除非你已明确告诉我要发布什么）。",
    ],
    askTitle: "可以这样问",
    asks: ["上个月有多少人在 Google 上找到我们？他们搜索了什么？", "还有哪些评价我没有回复？", "发布 12 月 31 日休息的通知，并设置节假日营业时间。"],
  }),
};
