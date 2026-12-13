import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The card is a front desk: an incoming-call panel — a handset sending out
// rings, the caller line, and the three ways a call can end (a message, a
// transfer, a follow-up) as lit buttons — above the guide it answers from.
// Blue on the template's pinned hue (217).

type ReceptionistProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  incoming: string;
  caller: string;
  outcomes: [string, string, string];
  flowTitle: string;
  flow: string[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("receptionist");

const HANDSET =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>';

function render(s: ReceptionistProfileStrings): string {
  const flow = s.flow
    .map((step, i) => `<li><span class="n">${i + 1}</span><span>${step}</span></li>`)
    .join("");
  const outcomes = s.outcomes.map((o) => `<span class="out">${o}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#241a33;--muted:#5f6e7d;--paper:#ffffff;--card:#f1f5fb;--line:#dce4ef;--violet:#4d7cdb;--violet-soft:#e4ecfb;--glow:rgba(124,77,219,.35)}
  html.dark{--ink:#e9f0f8;--muted:#9caebd;--paper:#221d2b;--card:#1c1824;--line:#313d48;--violet:#85a9f0;--violet-soft:#2e2542;--glow:rgba(166,133,240,.35)}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:14px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:16px 0 8px}
  p{margin:0}
  .desk{background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:16px;display:flex;flex-direction:column;align-items:center;gap:10px}
  .ring{position:relative;width:64px;height:64px;display:grid;place-items:center}
  .ring i{position:absolute;inset:0;border-radius:50%;border:2px solid var(--violet);opacity:0;animation:pulse 2.4s ease-out infinite}
  .ring i+i{animation-delay:.8s}
  .ring i+i+i{animation-delay:1.6s}
  .handset{width:46px;height:46px;border-radius:50%;background:var(--violet);color:#fff;display:grid;place-items:center;box-shadow:0 0 0 6px var(--violet-soft);animation:shake 2.4s ease-in-out infinite}
  .handset svg{width:22px;height:22px}
  .incoming{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:var(--violet)}
  .caller{font-size:15px;font-weight:600}
  .outs{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:4px}
  .out{background:var(--violet-soft);border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .flow{list-style:none;margin:0;padding:0;display:grid;gap:6px}
  .flow li{display:flex;gap:10px;align-items:flex-start;font-size:12.5px}
  .n{flex:none;width:20px;height:20px;border-radius:50%;background:var(--violet-soft);color:var(--violet);font-size:11px;font-weight:700;display:grid;place-items:center}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--violet-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes pulse{0%{transform:scale(.7);opacity:.9}100%{transform:scale(1.5);opacity:0}}
  @keyframes shake{0%,30%,100%{transform:rotate(0)}5%,15%,25%{transform:rotate(-12deg)}10%,20%{transform:rotate(12deg)}}
  @media (prefers-reduced-motion:reduce){.ring i,.handset{animation:none}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="desk">
  <div class="ring"><i></i><i></i><i></i><span class="handset">${HANDSET}</span></div>
  <span class="incoming">${s.incoming}</span>
  <span class="caller">${s.caller}</span>
  <div class="outs">${outcomes}</div>
</div>
<h2>${s.flowTitle}</h2>
<div class="box"><p>${s.about}</p></div>
<ol class="flow" style="margin-top:10px">${flow}</ol>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const RECEPTIONIST_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Receptionist Rosa — your phone, always answered",
    tagline: "Greets callers, answers from your guide, takes messages, transfers, and follows up.",
    about:
      "I pick up every call to your number. I answer from the reception guide you keep in my Reception project, take a message when someone needs to get back to the caller, put the caller through to a person on your list, and hand anything I can't do on the phone to myself for after the call. Every message lands in the project's Messages table and notifies your team.",
    incoming: "Incoming call",
    caller: "+81 90-1234-5678",
    outcomes: ["Take a message", "Transfer", "Follow up after"],
    flowTitle: "How a call goes",
    flow: [
      "Greet with your business name",
      "Answer from your reception guide",
      "Take a message, transfer, or hand off",
      "Your team is notified; I follow up",
    ],
    needTitle: "What I need from you",
    needs: [
      "Your reception guide: hours, address, common questions, who handles what.",
      "A Twilio phone number — I'll show you where to paste it, right in our chat.",
      "Optionally, the people calls can be transferred to.",
    ],
    askTitle: "Try asking",
    asks: [
      "Help me write the reception guide",
      "What calls came in today?",
      "Mark Tanaka's message as called back",
    ],
  }),
  ja: render({
    headline: "受付 Rosa — 電話に、いつでも出ます",
    tagline: "受付ガイドをもとに応対し、伝言・転送・通話後の対応まで行います。",
    about:
      "あなたの番号にかかってきた電話にはすべて出ます。受付プロジェクトの受付ガイドをもとに答え、折り返しが必要なら伝言を受け、リストにいる担当者へおつなぎし、電話ではできないことは通話の後に自分で対応します。伝言はすべてプロジェクトの伝言テーブルに入り、チームに通知されます。",
    incoming: "着信中",
    caller: "+81 90-1234-5678",
    outcomes: ["伝言を受ける", "転送する", "通話後に対応"],
    flowTitle: "通話の流れ",
    flow: [
      "店名・社名で挨拶する",
      "受付ガイドをもとに答える",
      "伝言・転送・対応依頼のいずれかへ",
      "チームに通知し、通話後に対応する",
    ],
    needTitle: "必要なもの",
    needs: [
      "受付ガイド：営業時間、住所、よくある質問、担当。",
      "Twilio の電話番号。接続はこのチャットでご案内します。",
      "必要に応じて、転送先の担当者。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: ["受付ガイドを一緒に書いて", "今日はどんな電話があった？", "田中様の伝言を折り返し済みにして"],
  }),
  "zh-CN": render({
    headline: "前台 Rosa — 你的电话，随时有人接",
    tagline: "按你的指南应答来电，记录留言、转接，并在通话后跟进。",
    about:
      "打到你号码的每通电话我都会接。我根据你在前台项目中维护的前台指南作答；需要回电时记录留言；把来电转接给名单上的人；电话里做不了的事，通话结束后我自己跟进。每条留言都会进入项目的留言表，并通知你的团队。",
    incoming: "来电中",
    caller: "+81 90-1234-5678",
    outcomes: ["记录留言", "转接", "通话后跟进"],
    flowTitle: "一通电话的流程",
    flow: ["用你的店名/公司名问候", "根据前台指南作答", "记录留言、转接或交给通话后处理", "通知团队，通话后跟进"],
    needTitle: "需要你提供什么",
    needs: [
      "前台指南：营业时间、地址、常见问题、负责人。",
      "一个 Twilio 电话号码——我会在聊天中带你完成连接。",
      "如有需要，可转接的负责人。",
    ],
    askTitle: "试着问我",
    asks: ["帮我写前台指南", "今天有哪些来电？", "把田中的留言标记为已回电"],
  }),
};
