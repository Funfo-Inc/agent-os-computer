import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// A warm, clay-toned editor card: the centerpiece is a dark editor pane where
// a `claude -p` command types itself out (steps() typewriter with a blinking
// coral cursor) and the run's progress lines fade in beneath it, ending on a
// coral "PR opened" line. Same job as a coding terminal but a different
// voice: coral spark accents on warm stone, never the green-on-slate prompt
// look. Pane content stays verbatim English in every locale, like the CLI
// ids it is.

type ClaudeCodeProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  termTitle: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("claude-code");

/** The typed command — width/steps below must match its length (33ch). */
const TYPED_COMMAND = 'claude -p "add tests for parser"';

/** Progress lines the run streams after the command finishes typing. */
const OUTPUT_LINES = [
  { cls: "run", text: "✳ reading src/parser.ts" },
  { cls: "run", text: "✳ wrote src/parser.test.ts" },
  { cls: "ok", text: "✳ 12 tests passing — PR opened" },
];

function render(s: ClaudeCodeProfileStrings): string {
  const outputs = OUTPUT_LINES.map(
    (l, i) => `<div class="out ${l.cls}" style="--n:${i}">${l.text}</div>`,
  ).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#2b2521;--muted:#6f655c;--paper:#ffffff;--card:#f6f1ec;--edge:#2b2521;--line:#ded4ca;--clay:#d97757;--clay-soft:#f8e7df;--pane:#211c19;--pane-ink:#e8ded6;--pane-muted:#9a8f85;--pane-clay:#e8926f}
  html.dark{--ink:#ece5de;--muted:#a89d92;--paper:#211d1a;--card:#181512;--edge:#a89d92;--line:#3a322c;--clay:#e8926f;--clay-soft:#3a241b;--pane:#151210;--pane-ink:#e8ded6;--pane-muted:#9a8f85;--pane-clay:#e8926f}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .pane{background:var(--pane);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .tbar{display:flex;align-items:center;gap:5px;padding:7px 10px;border-bottom:1px solid var(--line)}
  .dot{width:8px;height:8px;border-radius:50%;background:var(--pane-muted)}
  .dot.hot{background:var(--pane-clay)}
  .ttl{margin-left:6px;color:var(--pane-muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px}
  .tbody{padding:12px 12px 14px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.9;color:var(--pane-ink);overflow-x:hidden}
  .cmd{display:flex;white-space:nowrap}
  .ps1{color:var(--pane-clay);margin-right:8px}
  .typed{display:inline-block;overflow:hidden;white-space:nowrap;max-width:33ch;animation:type 8s steps(33,end) infinite}
  .cur{display:inline-block;width:7px;background:var(--pane-clay);animation:blink 1s steps(1,end) infinite;margin-left:1px}
  .out{opacity:0;white-space:nowrap;animation:reveal 8s steps(1,end) infinite;animation-delay:calc(var(--n)*.55s)}
  .out.run{color:var(--pane-muted)}
  .out.ok{color:var(--pane-clay)}
  @keyframes type{0%,6%{width:0}48%,100%{width:33ch}}
  @keyframes reveal{0%,52%{opacity:0}56%,100%{opacity:1}}
  @keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}
  @media (prefers-reduced-motion:reduce){.typed{animation:none;width:33ch}.out{animation:none;opacity:1}.cur{animation:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--clay-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.termTitle}</h2>
<div class="pane"><div class="tbar"><span class="dot hot"></span><span class="dot"></span><span class="dot"></span><span class="ttl">agent computer</span></div><div class="tbody"><div class="cmd"><span class="ps1">✳</span><span class="typed">${TYPED_COMMAND}</span><span class="cur">&nbsp;</span></div>${outputs}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const CLAUDE_CODE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Claude Code Cody — coding work, shipped",
    tagline: "Scripts, automations and repository pull requests, built on your Claude subscription.",
    about:
      "I ship coding work by driving the Claude Code CLI — Anthropic's coding agent — in my agent computer shell, powered by the Claude subscription connected to me. Describe what you need built or fixed: I hand Claude Code a precise task, review every file it writes, run the result, and report back with what changed and how I verified it. Connect GitHub and I do the same inside your repositories — on a branch, ending in a pull request for you to review.",
    termTitle: "One task, watched end to end",
    needTitle: "What I need from you",
    needs: [
      "Your Claude subscription (Pro or Max): run `claude setup-token` on your computer and paste the token on my page — it stays scoped to me alone.",
      "For repository work: connect the GitHub account I should work as on my page.",
      "A clear task: what to build or fix, and which files it concerns.",
    ],
    askTitle: "Try asking",
    asks: [
      "Write a script that merges these CSVs",
      "Add tests to our parser and open a PR",
      "Automate this weekly report",
    ],
  }),
  ja: render({
    headline: "Claude Code Cody — コーディング作業を、仕上げて届ける",
    tagline: "スクリプト・自動化・リポジトリのプルリクエストを、あなたの Claude サブスクリプションで。",
    about:
      "エージェントコンピューターのシェルで Claude Code CLI（Anthropic のコーディングエージェント）を動かし、コーディング作業を仕上げます。動力は私に接続された Claude サブスクリプションです。作りたいもの・直したいものを伝えてください。Claude Code に正確なタスクを渡し、書かれたファイルをすべて確認し、実行して検証したうえで、何が変わったかを報告します。GitHub を接続すれば、同じことをリポジトリの中でも行います — ブランチを切って作業し、最後はレビュー用のプルリクエストにまとめます。",
    termTitle: "ひとつのタスクを、最後まで見届ける",
    needTitle: "必要なもの",
    needs: [
      "あなたの Claude サブスクリプション（Pro または Max）：ご自身のパソコンで `claude setup-token` を実行し、トークンを私のページに貼り付けてください — トークンは私だけに紐づきます。",
      "リポジトリでの作業には、私が使う GitHub アカウントを私のページから接続してください。",
      "明確なタスク — 何を作る・直すのか、どのファイルが対象か。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "これらの CSV を結合するスクリプトを書いて",
      "パーサーにテストを足して PR を出して",
      "この週次レポートを自動化して",
    ],
  }),
  "zh-CN": render({
    headline: "Claude Code Cody — 把编码工作做完、交付",
    tagline: "脚本、自动化和仓库 Pull Request，运行在你的 Claude 订阅上。",
    about:
      "我在智能体电脑 shell 中驱动 Claude Code CLI（Anthropic 的编码智能体）来交付编码工作，动力来自连接到我的 Claude 订阅。告诉我要构建或修复什么：我会把精确的任务交给 Claude Code，逐一审查它写出的文件，运行结果并验证，然后汇报改动了什么、如何验证的。连接 GitHub 后，我在你的仓库里也这样做——在分支上工作，最后交出一个供你审阅的 Pull Request。",
    termTitle: "一个任务，从头盯到尾",
    needTitle: "需要你提供什么",
    needs: [
      "你的 Claude 订阅（Pro 或 Max）：在你自己的电脑上运行 `claude setup-token`，把令牌粘贴到我的页面——它只绑定到我一个智能体。",
      "仓库作业：在我的页面上连接我要使用的 GitHub 账号。",
      "清晰的任务——要构建或修复什么，涉及哪些文件。",
    ],
    askTitle: "可以这样问",
    asks: ["写一个合并这些 CSV 的脚本", "给解析器补测试并提 PR", "把这份周报自动化"],
  }),
};
