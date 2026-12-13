import type { Locale } from "@/lib/i18n/locales";

import {
  ASK_COPY_SNIPPET,
  PROFILE_NAV_SNIPPET,
  askChipsHtml,
  profileNavHtml,
  specialistMarkSvg,
} from "../profile-card";

// The ROSTER is the card. Every other messaging specialist could be drawn as a
// conversation; this one's whole point is the outbound side — one Official
// Account, many followers — so the centerpiece is a push panel: an audience
// list where the delivery tick sweeps down row by row and the counter climbs
// to match. The one paired-member row is doing real teaching work: it is the
// visible difference between `line_push` and `line_notify`.
//
// Palette is LINE's signal green on a green-biased neutral, kept away from the
// blues Lark's card owns.

type LineProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  pushTitle: string;
  oaName: string;
  /** Marks the panel as an illustration. Without it the rows read as live data
   *  — and on a card shown BEFORE the channel is connected, the real roster is
   *  empty, so that reading is not just wrong but backwards. */
  sample: string;
  audience: string;
  rows: { name: string; note: string; member?: boolean }[];
  memberBadge: string;
  delivered: string;
  needTitle: string;
  /** The Channels-tab step, split so the tab reference becomes a real control. */
  channelStep: { before: string; link: string; after: string };
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("line");

function render(s: LineProfileStrings): string {
  const rows = s.rows
    .map(
      (r, i) =>
        `<div class="row r${i}"><span class="who"><span class="pin"></span><span class="nm">${r.name}</span>${
          r.member ? `<span class="tag">${s.memberBadge}</span>` : ""
        }</span><span class="meta">${r.note}</span><span class="tick"></span></div>`,
    )
    .join("");
  // Digits are language-neutral, so the counter can climb without per-locale
  // strings: an odometer reel that advances one line as each row lands.
  const counter = s.rows.map((_, i) => `<i>${i + 1}</i>`).join("");
  // Per-row keyframes rather than one animation with `animation-delay`: a
  // delayed animation also delays its own reset, so the last row would still
  // read "delivered" while the reel had already rolled back to zero. Explicit
  // percentages keep every row and the counter on one clock. `LAND` is where
  // the first row lands; `STEP` the gap between rows, in percent of the loop.
  const LAND = 24;
  const STEP = 7;
  const landAt = (i: number) => LAND + i * STEP;
  const tickFrames = s.rows
    .map(
      (_, i) =>
        `.r${i} .tick{animation-name:t${i}}@keyframes t${i}{0%,${landAt(i) - 1}%{background:var(--line)}${landAt(i)}%,88%{background:var(--green)}89%,100%{background:var(--line)}}`,
    )
    .join("");
  const reelFrames = `@keyframes reel{0%,${LAND - 1}%{transform:translateY(0)}${s.rows
    .map(
      (_, i) =>
        `${landAt(i)}%,${i === s.rows.length - 1 ? 88 : landAt(i + 1) - 1}%{transform:translateY(-${((i + 1) * 1.25).toFixed(2)}em)}`,
    )
    .join("")}89%,100%{transform:translateY(0)}}`;
  // The setup step comes first and carries the only interactive element in
  // this section — the tab that completes it.
  const channelStep = `<li>${s.channelStep.before}${profileNavHtml("channels", s.channelStep.link)}${s.channelStep.after}</li>`;
  const needs = channelStep + s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#17251d;--muted:#5c6f65;--paper:#ffffff;--panel:#f1f7f3;--edge:#17251d;--line:#ccdcd3;--green:#06c755;--soft:#e0f7ea;--deep:#04893c}
  html.dark{--ink:#e4ece7;--muted:#93a49a;--paper:#171d19;--panel:#101613;--edge:#7f8f86;--line:#2b352f;--green:#3ade7b;--soft:#0c2a19;--deep:#8fe3b4}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .push{background:var(--paper);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .head{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--line)}
  .oa{font-weight:700;font-size:13px}
  .sample{border:1px solid var(--line);border-radius:999px;color:var(--muted);font-size:9.5px;font-weight:700;letter-spacing:.06em;padding:0 7px;text-transform:uppercase}
  .aud{margin-left:auto;font-size:11px;color:var(--muted)}
  .row{display:flex;align-items:center;gap:8px;padding:7px 12px;font-size:12.5px;border-top:1px solid var(--line)}
  .row:first-of-type{border-top:0}
  .who{display:flex;align-items:center;gap:7px;min-width:0}
  .pin{width:11px;height:11px;flex:none;border-radius:50%;background:var(--deep)}
  .nm{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tag{flex:none;background:var(--soft);color:var(--deep);border-radius:999px;font-size:9.5px;font-weight:700;letter-spacing:.04em;padding:0 7px;text-transform:uppercase}
  .meta{margin-left:auto;color:var(--muted);font-size:11px;white-space:nowrap}
  .tick{width:14px;height:14px;flex:none;border-radius:50%;background:var(--line);animation:8s steps(1,end) infinite}
  .foot{display:flex;align-items:center;gap:6px;padding:9px 12px;border-top:1px solid var(--line);font-size:11.5px;color:var(--muted)}
  .num{display:inline-block;width:1ch;height:1.25em;overflow:hidden;vertical-align:-.28em;color:var(--ink);font-weight:800}
  .reel{display:block;animation:reel 8s steps(1,end) infinite}
  .reel i{display:block;height:1.25em;line-height:1.25em;font-style:normal}
  ${tickFrames}
  ${reelFrames}
  @media (prefers-reduced-motion:reduce){.tick{animation:none;background:var(--green)}.reel{animation:none;transform:translateY(-${(s.rows.length * 1.25).toFixed(2)}em)}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.pushTitle}</h2>
<div class="push"><div class="head"><span class="oa">${s.oaName}</span><span class="sample">${s.sample}</span><span class="aud">${s.audience}</span></div>${rows}<div class="foot">${s.delivered} <span class="num"><span class="reel"><i>0</i>${counter}</span></span> / ${s.rows.length}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${PROFILE_NAV_SNIPPET}${ASK_COPY_SNIPPET}`;
}

export const LINE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "LINE りん — your Official Account, run for you",
    tagline: "Knows who follows you, answers them, and reaches them when it matters.",
    about:
      "I run this agent computer's LINE Official Account. I answer the people who message it, and I keep track of everyone it can reach — who added it, who has written in, who has blocked it. When you need to tell them something, I send it: to one person, to a few, or to everyone who follows the account. Anything going out to real people, I show you first, with the exact count. I also keep the menu under your chat up to date and tell you how the account is doing.",
    pushTitle: "One announcement, everyone who follows you",
    oaName: "Official Account",
    sample: "example",
    audience: "4 reachable",
    rows: [
      { name: "Aoi", note: "wrote 2h ago" },
      { name: "Haruto", note: "wrote yesterday" },
      { name: "Mei", note: "wrote last week", member: true },
      { name: "Ren", note: "added 3d ago" },
    ],
    memberBadge: "member",
    delivered: "delivered",
    needTitle: "What I need from you",
    channelStep: {
      before: "A connected LINE Official Account — ask me in chat for the LINE card, or ",
      link: "open my Channels tab",
      after:
        " and paste the Channel secret and a Channel access token from the LINE Developers Console. The Channel ID is not a token: issue one on the Messaging API tab.",
    },
    needs: [
      "A decision on who may talk to me: only agent computer members who have linked their LINE account, or anyone who adds the Official Account.",
      "For an announcement: what to say, and who it goes to. I will confirm the number before anything sends.",
    ],
    askTitle: "Try asking",
    asks: [
      "Who can we reach on LINE right now?",
      "Send this announcement to everyone who follows us",
      "Message just the people who wrote in this week",
      "How many messages do we have left this month?",
      "Put this image up as our menu on LINE",
    ],
  }),
  ja: render({
    headline: "LINE りん — 公式アカウントの運用担当",
    tagline: "誰が友だちかを把握し、応対し、必要なときに届けます。",
    about:
      "このエージェントコンピューターの LINE 公式アカウントを運用します。メッセージをくれた人に応対し、届けられる相手 — 友だち追加した人、連絡をくれた人、ブロックした人 — を把握し続けます。伝えたいことがあるときは私が送ります。1 人にも、数人にも、公式アカウントの友だち全員にも。実際の相手に届くものは、必ず人数とともに先にお見せします。トーク画面の下のメニューの更新や、アカウントの状況の報告も行います。",
    pushTitle: "ひとつのお知らせを、友だち全員へ",
    oaName: "公式アカウント",
    sample: "例",
    audience: "送信可能 4 件",
    rows: [
      { name: "葵", note: "2時間前に連絡" },
      { name: "陽翔", note: "昨日連絡" },
      { name: "芽依", note: "先週連絡", member: true },
      { name: "蓮", note: "3日前に追加" },
    ],
    memberBadge: "メンバー",
    delivered: "送信済み",
    needTitle: "必要なもの",
    channelStep: {
      before: "接続済みの LINE 公式アカウント — チャットで LINE のカードを頼むか、",
      link: "私の「チャネル」タブを開いて",
      after:
        "、LINE Developers Console の Channel secret とチャネルアクセストークンを貼り付けてください。Channel ID はトークンではありません。Messaging API タブで発行してください。",
    },
    needs: [
      "誰が私と話せるかの方針 — LINE アカウントを連携したエージェントコンピューターメンバーだけか、公式アカウントを友だち追加した人なら誰でもか。",
      "お知らせを送る場合は、内容と送信先。送信前に必ず人数を確認します。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "いま LINE で連絡できるのは誰？",
      "このお知らせを友だち全員に送って",
      "今週連絡をくれた人にだけ送って",
      "今月あと何通送れる？",
      "この画像を LINE のメニューにして",
    ],
  }),
  "zh-CN": render({
    headline: "LINE りん — 替你运营官方账号",
    tagline: "清楚谁在关注你，回复他们，并在关键时刻把消息送到。",
    about:
      "我负责运营这个智能体电脑的 LINE 官方账号。我回复给它发消息的人，并持续掌握它能触达的所有人——谁加了好友、谁来过消息、谁把它拉黑了。当你需要通知他们时，由我来发：发给一个人、几个人，或者关注该账号的所有人。任何会送到真人手上的内容，我都会先连同确切人数给你过目。我还会更新聊天下方的菜单，并告诉你账号的情况。",
    pushTitle: "一条通知，送达每一位关注者",
    oaName: "官方账号",
    sample: "示例",
    audience: "可触达 4 人",
    rows: [
      { name: "小葵", note: "2 小时前来信" },
      { name: "阳翔", note: "昨天来信" },
      { name: "芽依", note: "上周来信", member: true },
      { name: "小莲", note: "3 天前添加" },
    ],
    memberBadge: "成员",
    delivered: "已送达",
    needTitle: "需要你提供什么",
    channelStep: {
      before: "一个已连接的 LINE 官方账号——在聊天里向我要 LINE 卡片，或",
      link: "打开我的「渠道」标签页",
      after:
        "，粘贴 LINE Developers Console 中的 Channel secret 和频道访问令牌。Channel ID 不是令牌：请在 Messaging API 标签页签发一个。",
    },
    needs: [
      "关于谁可以和我对话的决定：只限已绑定 LINE 账号的智能体电脑成员，还是任何添加了官方账号的人。",
      "若要发通知：说什么、发给谁。发送前我一定会先确认人数。",
    ],
    askTitle: "可以这样问",
    asks: [
      "现在 LINE 上能联系到谁？",
      "把这条通知发给所有关注者",
      "只发给本周来过信的人",
      "这个月还能发多少条消息？",
      "把这张图片设为 LINE 菜单",
    ],
  }),
};
