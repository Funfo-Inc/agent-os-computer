import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// Sentry is one moment: a release goes out and an error starts climbing. The
// card is built around a single triaged issue — a dark aubergine pane (Sentry's
// own deep purple, and what keeps it apart from office's violet-on-paper desk)
// holding the issue header, an event sparkline split by a release marker, the
// in-app frame that threw, and the verdict. The one animation is the spike:
// the bars after the release rise in error red. The error text and the frames
// are code, so they stay English in every locale.

type SentryProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  paneTitle: string;
  badge: string;
  events: string;
  users: string;
  release: string;
  inApp: string;
  verdictLabel: string;
  verdict: string;
  domains: { label: string; caption: string }[];
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("sentry");

const ERROR_TITLE = "TypeError: Cannot read properties of undefined (reading 'total')";

// Hourly event counts, oldest first. The release lands before bar RELEASE_AT;
// every bar from there on is the regression and carries the spike animation.
const BARS = [3, 2, 4, 3, 2, 3, 4, 2, 3, 2, 3, 4, 3, 2, 3, 18, 24, 31, 27, 34, 29, 36, 33, 38];
const RELEASE_AT = 15;

function sparkline(release: string): string {
  const w = 8;
  const gap = 3;
  const h = 40;
  const max = Math.max(...BARS);
  const bars = BARS.map((v, i) => {
    const bh = Math.max(5, Math.round((v / max) * h));
    const cls = i >= RELEASE_AT ? ` class="spike" style="animation-delay:${((i - RELEASE_AT) * 0.08).toFixed(2)}s"` : "";
    return `<rect${cls} x="${i * (w + gap)}" y="${h - bh}" width="${w}" height="${bh}" rx="1.5"/>`;
  }).join("");
  const mx = RELEASE_AT * (w + gap) - gap / 2;
  const width = BARS.length * (w + gap) - gap;
  return `<svg class="spark" viewBox="0 -14 ${width} ${h + 14}" preserveAspectRatio="none" aria-hidden="true"><line class="rel" x1="${mx}" y1="-12" x2="${mx}" y2="${h}"/><text class="rel-t" x="${mx + 4}" y="-4">${release}</text>${bars}</svg>`;
}

function render(s: SentryProfileStrings): string {
  const domains = s.domains
    .map(
      (d) =>
        `<div class="dom"><span class="dom-label">${d.label}</span><span class="dom-cap">${d.caption}</span></div>`,
    )
    .join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1f1a2e;--muted:#6b6480;--paper:#ffffff;--card:#f4f2f8;--line:#e2deeb;--bl:#6a4cf0;--bl-soft:#ebe6ff;--pane:#261d38;--pane-line:#3d3257;--pane-ink:#ece8f6;--pane-muted:#a79dc0;--err:#f0506e;--calm:#7d6bc4}
  html.dark{--ink:#eeebf6;--muted:#a9a2bd;--paper:#221d2e;--card:#1c1827;--line:#3a3349;--bl:#9d86ff;--bl-soft:#2e2550;--pane:#140f20;--pane-line:#352b4b;--pane-ink:#ece8f6;--pane-muted:#9c92b6;--err:#ff6f88;--calm:#6c5bb0}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .desk{display:flex;gap:14px;align-items:stretch;flex-wrap:wrap;margin-top:16px}
  .pane{flex:1.3;min-width:260px;background:var(--pane);color:var(--pane-ink);border:1px solid var(--pane-line);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:9px}
  .p-title{font-size:11px;font-weight:700;letter-spacing:.16em;color:var(--pane-muted);border-bottom:1px dashed var(--pane-line);padding-bottom:6px}
  .p-head{display:flex;align-items:center;gap:8px;font-size:12px}
  .dot{width:8px;height:8px;border-radius:999px;background:var(--err);flex:none}
  .sid{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700}
  .badge{margin-left:auto;font-size:10px;font-weight:800;letter-spacing:.08em;color:var(--err);border:1px solid var(--err);border-radius:999px;padding:1px 8px}
  .err{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.45;word-break:break-word}
  .meta{display:flex;gap:12px;font-size:11px;color:var(--pane-muted)}
  .meta b{color:var(--pane-ink)}
  .spark{width:100%;height:58px;display:block}
  .spark rect{fill:var(--calm)}
  .spark rect.spike{fill:var(--err);transform-box:fill-box;transform-origin:bottom;animation:rise 3.2s ease-out infinite}
  .rel{stroke:var(--pane-muted);stroke-width:1;stroke-dasharray:3 3}
  .rel-t{fill:var(--pane-muted);font-size:9px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
  .frame{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;background:rgba(255,255,255,.06);border-left:3px solid var(--err);border-radius:6px;padding:5px 8px;display:flex;gap:8px;align-items:baseline}
  .frame .tag{font-family:ui-sans-serif,system-ui,sans-serif;font-size:9px;font-weight:800;letter-spacing:.08em;color:var(--err);flex:none}
  .frame .loc{word-break:break-all}
  .verdict{font-size:12px;line-height:1.45}
  .verdict b{color:var(--err)}
  .doms{flex:1;min-width:180px;display:flex;flex-direction:column;gap:8px}
  .dom{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:7px 10px}
  .dom-label{display:block;font-weight:700;font-size:13px;color:var(--bl)}
  .dom-cap{color:var(--muted);font-size:11px;line-height:1.4}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--bl-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes rise{0%{transform:scaleY(.12);opacity:.35}35%,100%{transform:scaleY(1);opacity:1}}
  @media (prefers-reduced-motion:reduce){.spark rect.spike{animation:none}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<div class="desk">
  <div class="pane">
    <div class="p-title">${s.paneTitle}</div>
    <div class="p-head"><span class="dot" aria-hidden="true"></span><span class="sid">CHECKOUT-4F2</span><span class="badge">${s.badge}</span></div>
    <div class="err">${ERROR_TITLE}</div>
    <div class="meta"><span><b>1,284</b> ${s.events}</span><span><b>312</b> ${s.users}</span></div>
    ${sparkline(s.release)}
    <div class="frame"><span class="tag">${s.inApp}</span><span class="loc">src/checkout/Summary.tsx:42 in renderTotal</span></div>
    <div class="verdict"><b>${s.verdictLabel}</b> ${s.verdict}</div>
  </div>
  <div class="doms">${domains}</div>
</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const SENTRY_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Sentry Sid — what broke, why, and since when",
    tagline:
      "Triages your production errors in Sentry: the issues that matter, the release that started them, and the line that threw.",
    about:
      "I work through this agent computer's Sentry connection, as the account that authorized it. I rank what's failing by the events and users it hits, read an issue down to the stack frame and breadcrumbs that explain it, line a regression up with the release that introduced it, and run Sentry's Seer root-cause analysis when the details alone don't say why. I only read unless you tell me to change something — resolving, assigning, or a note on an issue always waits for your OK.",
    paneTitle: "ONE ISSUE, TRIAGED",
    badge: "REGRESSED",
    events: "events",
    users: "users",
    release: "v2.14.0",
    inApp: "IN APP",
    verdictLabel: "Likely cause:",
    verdict: "the cart total is read before the cart loads — first seen with v2.14.0.",
    domains: [
      { label: "Issues & errors", caption: "stack traces, breadcrumbs, tags, affected users" },
      { label: "Traces & performance", caption: "slow endpoints, spans, profiles" },
      { label: "Releases & monitors", caption: "regressions per release, cron and uptime checks" },
    ],
    needTitle: "What I need from you",
    needs: [
      "Authorize the Sentry connection from my detail page — one sign-in, no token to paste.",
      "Which organization, project, and environment matter most to you.",
      "Your OK before I resolve, assign, or change anything in Sentry.",
    ],
    askTitle: "Try asking",
    asks: [
      "What broke since the last release?",
      "Triage this Sentry issue for me",
      "Which errors hit the most users this week?",
    ],
  }),
  ja: render({
    headline: "Sentry Sid — 何が、なぜ、いつから壊れたか",
    tagline:
      "Sentry の本番エラーをトリアージします。重要な Issue、それを持ち込んだリリース、例外を投げた行まで。",
    about:
      "このエージェントコンピューターの Sentry 接続を通じて、認可したアカウントとして働きます。影響したイベント数とユーザー数で障害に優先順位を付け、Issue をスタックフレームとブレッドクラムまで読み解き、リグレッションをそれを持ち込んだリリースと突き合わせ、詳細だけでは原因が分からないときは Sentry の Seer による根本原因分析を実行します。指示がない限り読み取りだけを行います — Issue の解決・担当者割り当て・メモの追加は、必ずあなたの承認を待ちます。",
    paneTitle: "ひとつの ISSUE を調査",
    badge: "再発",
    events: "イベント",
    users: "ユーザー",
    release: "v2.14.0",
    inApp: "アプリ内",
    verdictLabel: "推定原因：",
    verdict: "カートの読み込み前に合計金額を参照している — v2.14.0 から発生。",
    domains: [
      { label: "Issue とエラー", caption: "スタック・ブレッドクラム・タグ・影響ユーザー" },
      { label: "トレースとパフォーマンス", caption: "遅いエンドポイント・スパン・プロファイル" },
      { label: "リリースとモニター", caption: "リリースごとのリグレッション、cron・稼働監視" },
    ],
    needTitle: "必要なもの",
    needs: [
      "詳細ページからの Sentry 接続の認可 — サインインひとつ、トークンの貼り付けは不要です。",
      "重視する組織・プロジェクト・環境。",
      "Sentry で解決・割り当て・変更を行う前の、あなたの承認。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "前回のリリース以降に何が壊れた？",
      "この Sentry の Issue を調査して",
      "今週いちばん多くのユーザーに影響したエラーは？",
    ],
  }),
  "zh-CN": render({
    headline: "Sentry Sid — 什么坏了、为什么、从何时起",
    tagline:
      "在 Sentry 中分诊你的生产错误：值得关注的 Issue、引入它的发布版本，以及抛出异常的那一行。",
    about:
      "我通过本智能体电脑的 Sentry 连接工作，身份就是完成授权的那个账号。我按受影响的事件数和用户数给故障排序，把一个 Issue 读到能解释它的堆栈帧和面包屑，把回归问题与引入它的发布版本对上号；当详情本身说明不了原因时，再运行 Sentry 的 Seer 根因分析。除非你让我修改，我只读不写——解决、指派 Issue 或添加备注，都会先等你确认。",
    paneTitle: "一个 ISSUE 的分诊",
    badge: "回归",
    events: "次事件",
    users: "位用户",
    release: "v2.14.0",
    inApp: "应用内",
    verdictLabel: "可能原因：",
    verdict: "购物车加载前就读取了合计金额——从 v2.14.0 开始出现。",
    domains: [
      { label: "Issue 与错误", caption: "堆栈、面包屑、标签、受影响用户" },
      { label: "追踪与性能", caption: "慢接口、Span、性能剖析" },
      { label: "发布与监控", caption: "按版本的回归、cron 与可用性检查" },
    ],
    needTitle: "需要你提供什么",
    needs: [
      "在我的详情页授权 Sentry 连接——一次登录，无需粘贴令牌。",
      "你最关心的组织、项目和环境。",
      "在我解决、指派或修改 Sentry 中的任何内容之前，你的确认。",
    ],
    askTitle: "可以这样问",
    asks: ["上次发布后有什么坏了？", "帮我分诊这个 Sentry Issue", "本周影响用户最多的错误是哪些？"],
  }),
};
