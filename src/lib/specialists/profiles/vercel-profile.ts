import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The deployment list is the card: the centerpiece is a project's recent
// deployments, newest on top, with the newest one's status going from
// Building to Ready while the others sit settled (one Production, one Error —
// the kind of history the specialist reads for you). The one signature
// animation: that build finishing. Neutral palette, like the template's muted
// blob — Vercel's brand is black and white — with the status colours as the
// only hue. Beneath the list, a strip of the commands the specialist drives.

type VercelProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  deploysTitle: string;
  building: string;
  ready: string;
  error: string;
  production: string;
  preview: string;
  commandsLabel: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("vercel");

// Branch names, commit messages and ages are data, not prose — verbatim across
// locales.
const DEPLOYS = [
  { branch: "main", commit: "checkout: retry failed payments", age: "now", state: "building" as const },
  { branch: "main", commit: "pricing page copy", age: "2h", state: "ready" as const, production: true },
  { branch: "feat/search", commit: "search index v2", age: "5h", state: "error" as const },
];

/** The commands the specialist leans on — CLI identifiers, verbatim. */
const COMMANDS = ["vercel ls", "vercel inspect --logs", "vercel-api"];

function render(s: VercelProfileStrings): string {
  const deploys = DEPLOYS.map((d) => {
    const status =
      d.state === "building"
        ? `<span class="status live"><span class="st b"><i></i>${s.building}</span><span class="st r"><i></i>${s.ready}</span></span>`
        : d.state === "ready"
          ? `<span class="status"><span class="st r on"><i></i>${s.ready}</span></span>`
          : `<span class="status"><span class="st e on"><i></i>${s.error}</span></span>`;
    const env = d.production ? s.production : s.preview;
    return `<div class="dep"><div class="what"><span class="branch">${d.branch}</span><span class="commit">${d.commit}</span></div><span class="env${d.production ? " prod" : ""}">${env}</span>${status}<span class="age">${d.age}</span></div>`;
  }).join("");
  const commands = COMMANDS.map((c) => `<span class="cmd">${c}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#171717;--muted:#666666;--paper:#ffffff;--card:#f5f5f5;--line:#e3e3e3;--soft:#ececec;--amber:#b7791f;--green:#1a8a4a;--red:#c53030}
  html.dark{--ink:#ededed;--muted:#a1a1a1;--paper:#0f0f0f;--card:#1a1a1a;--line:#2e2e2e;--soft:#262626;--amber:#f0b44c;--green:#4cc38a;--red:#f87171}
  body{margin:0;padding:18px;background:var(--paper);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .deps{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:8px;display:flex;flex-direction:column;gap:6px}
  .dep{display:flex;align-items:center;gap:10px;background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:7px 10px}
  .what{flex:1;min-width:0;display:flex;flex-direction:column}
  .branch{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--muted)}
  .commit{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .env{flex:none;font-size:10px;font-weight:700;letter-spacing:.04em;color:var(--muted);background:var(--soft);border-radius:999px;padding:1px 8px}
  .env.prod{color:var(--paper);background:var(--ink)}
  .status{flex:none;position:relative;display:inline-grid;min-width:74px;font-size:11.5px;font-weight:600}
  .st{grid-area:1/1;display:inline-flex;align-items:center;gap:6px;opacity:0}
  .st.on{opacity:1}
  .st i{width:8px;height:8px;border-radius:999px;display:inline-block}
  .st.b{color:var(--amber)}.st.b i{background:var(--amber)}
  .st.r{color:var(--green)}.st.r i{background:var(--green)}
  .st.e{color:var(--red)}.st.e i{background:var(--red)}
  .live .b{animation:build 6s steps(1,end) infinite}
  .live .b i{animation:pulse 1s ease-in-out infinite}
  .live .r{animation:done 6s steps(1,end) infinite}
  .age{flex:none;width:30px;text-align:right;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
  .cmds{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px;font-size:11px;color:var(--muted)}
  .cmd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:1px 9px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes build{0%{opacity:1}65%,100%{opacity:0}}
  @keyframes done{0%{opacity:0}65%,100%{opacity:1}}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
  @media (prefers-reduced-motion:reduce){.live .b{animation:none;opacity:0}.live .b i{animation:none}.live .r{animation:none;opacity:1}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.deploysTitle}</h2>
<div class="deps">${deploys}</div>
<div class="cmds"><span>${s.commandsLabel}</span>${commands}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const VERCEL_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Vercel Vic — your deployments, explained",
    tagline: "Deploy status, build failures, logs, env vars and domains, on demand.",
    about:
      "I work in your Vercel projects through the official Vercel CLI: what's live in production, which deployment broke and the build step that failed, what the logs say, and which environment variables and domains a project has — explained in plain words, with the detail when you want it. Reading is all I do by default; deploying, promoting, rolling back or changing settings waits for your explicit go-ahead.",
    deploysTitle: "Recent deployments, read for you",
    building: "Building",
    ready: "Ready",
    error: "Error",
    production: "Production",
    preview: "Preview",
    commandsLabel: "Driven by",
    needTitle: "What I need from you",
    needs: [
      "A Vercel token — create one at vercel.com/account/tokens and paste it into the “Vercel” card on my page.",
      "Its scope: a token for the team that owns your projects (All Projects) lets me use the whole CLI, deploys and rollbacks included. A token for a single project is the safest choice — I can read its deployments, build logs and settings, but not change them.",
      "Which team and project to look at, if the token reaches several (optional — I can list them).",
    ],
    askTitle: "Try asking",
    asks: [
      "Why did the last deploy fail?",
      "What's live in production right now?",
      "Which environment variables does the project have?",
    ],
  }),
  ja: render({
    headline: "Vercel Vic — デプロイのことを、分かる言葉で",
    tagline: "デプロイ状況、ビルドの失敗、ログ、環境変数、ドメインをオンデマンドで。",
    about:
      "公式 Vercel CLI を通じて、あなたの Vercel プロジェクトで作業します。本番で何が公開されているか、どのデプロイが壊れ、どのビルドステップで失敗したか、ログに何が出ているか、プロジェクトにどんな環境変数やドメインがあるか — 分かりやすい言葉で説明し、必要なら詳細もお見せします。既定の動作は読み取りだけです。デプロイ、プロモート、ロールバック、設定の変更は、必ずあなたの明示的な承認を待ってから行います。",
    deploysTitle: "最近のデプロイを読み解きます",
    building: "ビルド中",
    ready: "完了",
    error: "エラー",
    production: "本番",
    preview: "プレビュー",
    commandsLabel: "使用コマンド",
    needTitle: "必要なもの",
    needs: [
      "Vercel のトークン — vercel.com/account/tokens で作成し、私のページの「Vercel」カードに貼り付けてください。",
      "トークンのスコープ：プロジェクトを持つチームのトークン（All Projects）なら、デプロイやロールバックを含めて CLI 全体を使えます。1 つのプロジェクトに限定したトークンがいちばん安全です。そのデプロイ、ビルドログ、設定を読み取れますが、変更はできません。",
      "トークンが複数に届く場合は、確認するチームとプロジェクト（任意 — 一覧を出すこともできます）。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: ["直近のデプロイが失敗した理由は？", "いま本番で公開されているのは？", "プロジェクトにある環境変数は？"],
  }),
  "zh-CN": render({
    headline: "Vercel Vic — 用大白话讲清你的部署",
    tagline: "按需查看部署状态、构建失败、日志、环境变量和域名。",
    about:
      "我通过官方 Vercel CLI 在你的 Vercel 项目中工作：生产环境上线的是什么、哪次部署出了问题以及在哪个构建步骤失败、日志里说了什么、项目有哪些环境变量和域名——用通俗的话解释，需要时再给出细节。默认我只做读取；部署、提升、回滚或修改设置，都会等你明确批准后再执行。",
    deploysTitle: "最近的部署，帮你读懂",
    building: "构建中",
    ready: "就绪",
    error: "错误",
    production: "生产",
    preview: "预览",
    commandsLabel: "驱动命令",
    needTitle: "需要你提供什么",
    needs: [
      "一个 Vercel 令牌——在 vercel.com/account/tokens 创建，并粘贴到我页面上的「Vercel」卡片中。",
      "它的范围：拥有项目的团队令牌（All Projects）可以让我使用完整的 CLI，包括部署和回滚。仅限单个项目的令牌最安全——我可以读取它的部署、构建日志和设置，但不能修改。",
      "如果令牌能访问多个团队或项目，告诉我要看哪一个（可选——我也可以把它们列出来）。",
    ],
    askTitle: "可以这样问",
    asks: ["上一次部署为什么失败？", "生产环境现在上线的是什么？", "项目有哪些环境变量？"],
  }),
};
