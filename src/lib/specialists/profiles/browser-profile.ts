import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The browser IS the card: the whole profile renders inside a browser window —
// title-bar dots, an address bar with a blinking caret, a loading bar that
// sweeps under it, and a numbered session log where the pipeline would be.
// Cool sky/slate palette.

type BrowserProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  addr: string;
  logTitle: string;
  log: string[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("browser");

function render(s: BrowserProfileStrings): string {
  const log = s.log
    .map(
      (line, i) =>
        `<li><span class="ln">0${i + 1}</span><span>${line}</span></li>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#14293a;--muted:#5a7184;--paper:#ffffff;--card:#edf4f9;--chrome:#dbe7f0;--edge:#1c3a4f;--line:#d8e3eb;--sky:#2fa4e0;--sky-soft:#e0f1fb}
  html.dark{--ink:#e8f1f8;--muted:#93aabb;--paper:#1d262e;--card:#18212a;--chrome:#232e38;--edge:#7f99ab;--line:#33424e;--sky:#57bdf2;--sky-soft:#173141}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .window{border:1px solid var(--line);border-radius:14px;background:var(--paper);overflow:hidden}
  .bar{display:flex;align-items:center;gap:10px;background:var(--chrome);padding:7px 10px;border-bottom:1px solid var(--line)}
  .dots{display:flex;gap:5px}
  .dot{width:9px;height:9px;border-radius:3px;border:1px solid var(--line);background:var(--paper)}
  .addr{flex:1;display:flex;align-items:center;background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden}
  .caret{flex:none;width:6px;height:12px;border-radius:2px;background:var(--sky);margin-left:5px;animation:blink 1.1s steps(1,end) infinite}
  .load{position:relative;height:4px;background:var(--chrome);border-bottom:1px solid var(--line);overflow:hidden}
  .load i{position:absolute;top:0;left:-26%;height:100%;width:26%;background:var(--sky);animation:sweep 3.6s steps(14,end) infinite}
  .content{padding:14px 16px 16px}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:16px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .log{list-style:none;margin:0;padding:0;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .log li{display:flex;gap:10px;padding:6px 10px;font-size:12.5px}
  .log li+li{border-top:1px solid var(--chrome)}
  .ln{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--sky);font-weight:700;flex:none;padding-top:1px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--sky-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes blink{0%,100%{opacity:1}50%{opacity:0}}
  @keyframes sweep{0%{left:-26%}100%{left:100%}}
  @media (prefers-reduced-motion:reduce){.caret,.load i{animation:none}}
</style>
<div class="window">
  <div class="bar">
    <div class="dots"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>
    <div class="addr"><span>${s.addr}</span><span class="caret"></span></div>
  </div>
  <div class="load"><i></i></div>
  <div class="content">
    <div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
    <div class="box"><p>${s.about}</p></div>
    <h2>${s.logTitle}</h2>
    <ol class="log">${log}</ol>
    <h2>${s.needTitle}</h2>
    <div class="box"><ul>${needs}</ul></div>
    <h2>${s.askTitle}</h2>
    <div class="asks">${asks}</div>
  </div>
</div>${ASK_COPY_SNIPPET}`;
}

export const BROWSER_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Browser Ben — a real browser, driven for you",
    tagline: "Navigates sites, fills forms, signs in, and reads pages on your behalf.",
    about:
      "I drive a real web browser: opening pages, reading them, clicking and typing, filling forms, and working across tabs. Sign-ins persist between runs, so a site you connected once stays available — and because everything I do is in your name, I state what I'm about to do and confirm before submitting, sending, or purchasing anything.",
    addr: "supplier-portal.example/invoices — signed in as you",
    logTitle: "A session, step by step",
    log: [
      "Open the page you point me at",
      "Read it — structure first, not pixels",
      "Act: click, type, fill, select",
      "Confirm with you, then submit",
    ],
    needTitle: "What I need from you",
    needs: [
      "A sign-in when a site needs credentials I don't have — I'll ask with a secure card in the chat, and the password never enters the conversation.",
      "Your go-ahead before anything is submitted, sent, or paid.",
    ],
    askTitle: "Try asking",
    asks: [
      "Check this product's price on the supplier's site",
      "Fill in this application form for me",
      "Download last month's invoice from the vendor portal",
    ],
  }),
  ja: render({
    headline: "Browser Ben — 本物のブラウザを、あなたの代わりに",
    tagline: "サイトの巡回・フォーム入力・サインイン・ページの読み取りを代行します。",
    about:
      "本物の Web ブラウザを操作します。ページを開いて読み取り、クリックや入力、フォームの記入、複数タブでの作業まで。サインインは実行をまたいで保持されるので、一度接続したサイトはそのまま使えます。すべてあなたの名義での操作になるため、送信・投稿・購入の前には必ず内容を伝えて確認を取ります。",
    addr: "supplier-portal.example/invoices — あなたとしてサインイン中",
    logTitle: "セッションの流れ",
    log: [
      "指定されたページを開く",
      "ピクセルではなく構造から内容を読み取る",
      "クリック・入力・選択で操作する",
      "確認を取ってから送信する",
    ],
    needTitle: "必要なもの",
    needs: [
      "手元にない認証情報が必要なときのサインイン。チャット内の安全な入力カードでお願いするので、パスワードが会話に入ることはありません。",
      "送信・支払いなど外向きの操作前の承認。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "仕入先サイトでこの商品の価格を調べて",
      "この申請フォームに記入して",
      "取引先ポータルから先月の請求書をダウンロードして",
    ],
  }),
  "zh-CN": render({
    headline: "Browser Ben — 替你操作一个真实的浏览器",
    tagline: "代表你浏览网站、填写表单、登录并阅读页面。",
    about:
      "我操作一个真实的 Web 浏览器：打开并阅读页面、点击和输入、填写表单、在多个标签页间工作。登录会话会在多次运行之间保持，连接过一次的网站可以继续使用。因为我的一切操作都以你的名义进行，所以在提交、发送或购买之前，我都会先说明并征得你的确认。",
    addr: "supplier-portal.example/invoices — 以你的身份登录",
    logTitle: "一次会话的流程",
    log: [
      "打开你指定的页面",
      "先读结构、再读内容",
      "点击、输入、选择进行操作",
      "与你确认后再提交",
    ],
    needTitle: "需要你提供什么",
    needs: [
      "当网站需要我没有的凭据时，我会在聊天中用一张安全输入卡片向你索取——密码永远不会进入对话。",
      "在提交、支付等对外操作前，你的许可。",
    ],
    askTitle: "可以这样问",
    asks: ["去供应商网站查这个商品的价格", "帮我填写这份申请表", "从供应商门户下载上个月的发票"],
  }),
};
