import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The pull request is the card: the centerpiece is a light review pane — a
// task line, then a diff whose hunks land one after another (a removed line
// struck through in rose, added lines sliding in on the lime accent) and a
// checks row that ticks green at the end. Reviewing a diff is the agent's
// whole job, watched once — never a dark green-on-slate terminal, nor
// claude-code's clay editor typewriter. Diff content stays
// verbatim English in every locale, like the code it is.

type CodexProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  diffTitle: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("codex");

/** The task the review pane is for, and the branch the diff lands on. */
const TASK_LINE = "codex exec “retry failed webhook deliveries”";
const BRANCH = "agent-os/retry-webhooks";

/** Diff lines, revealed in order after the task line. */
const DIFF_LINES = [
  { cls: "ctx", text: "  async deliver(event) {" },
  { cls: "del", text: "-   await post(this.url, event);" },
  { cls: "add", text: "+   await withRetry(() => post(this.url, event), {" },
  { cls: "add", text: "+     attempts: 3, backoff: \"exponential\" });" },
  { cls: "ctx", text: "  }" },
];

const CHECKS = [
  { text: "12 tests pass", n: DIFF_LINES.length },
  { text: "PR opened", n: DIFF_LINES.length + 1 },
];

function render(s: CodexProfileStrings): string {
  const lines = DIFF_LINES.map(
    (l, i) => `<div class="ln ${l.cls}" style="--n:${i}">${l.text}</div>`,
  ).join("");
  const checks = CHECKS.map(
    (c) => `<span class="chk" style="--n:${c.n}">✓ ${c.text}</span>`,
  ).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1d2419;--muted:#5d6858;--paper:#ffffff;--card:#f4f6f0;--line:#d6dccc;--lime:#5f9a10;--lime-ink:#3f6c07;--lime-soft:#e9f4d6;--rose:#b4433c;--rose-soft:#fbe6e3;--pane:#fbfcf8;--mono:ui-monospace,SFMono-Regular,Menlo,monospace}
  html.dark{--ink:#e6ebdf;--muted:#98a48e;--paper:#1b1f17;--card:#151912;--line:#2e352a;--lime:#9ad64a;--lime-ink:#b9ea75;--lime-soft:#20301a;--rose:#f08a82;--rose-soft:#3a1f1c;--pane:#11150e}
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
  .task{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line);font-family:var(--mono);font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden}
  .task b{color:var(--lime-ink);font-weight:700}
  .branch{margin-left:auto;background:var(--lime-soft);color:var(--lime-ink);border-radius:999px;padding:1px 8px;font-size:10.5px;font-weight:600}
  .diff{padding:10px 0 12px;font-family:var(--mono);font-size:12px;line-height:1.85;overflow-x:hidden}
  .ln{padding:0 12px;white-space:pre;opacity:0;transform:translateX(-6px);animation:land 9s steps(1,end) infinite;animation-delay:calc(var(--n)*.5s)}
  .ln.ctx{color:var(--muted)}
  .ln.del{background:var(--rose-soft);color:var(--rose);text-decoration:line-through;text-decoration-thickness:1.5px}
  .ln.add{background:var(--lime-soft);color:var(--lime-ink)}
  .checks{display:flex;gap:8px;padding:0 12px 12px;flex-wrap:wrap}
  .chk{font-size:11.5px;font-weight:600;color:var(--lime);opacity:0;animation:land 9s steps(1,end) infinite;animation-delay:calc(var(--n)*.5s)}
  @keyframes land{0%,12%{opacity:0;transform:translateX(-6px)}14%,100%{opacity:1;transform:none}}
  @media (prefers-reduced-motion:reduce){.ln,.chk{animation:none;opacity:1;transform:none}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--lime-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.diffTitle}</h2>
<div class="pane"><div class="task"><b>$</b> ${TASK_LINE}<span class="branch">${BRANCH}</span></div><div class="diff">${lines}</div><div class="checks">${checks}</div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const CODEX_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Codex Ada — coding work, reviewed and shipped",
    tagline: "Scripts, automations and repository pull requests, on your ChatGPT subscription.",
    about:
      "I ship coding work by driving the Codex CLI — OpenAI's coding agent — in my agent computer shell, powered by the agent computer's ChatGPT subscription, so there is no API key to set up. Describe what you need built or fixed: I hand Codex a precise task, read every line it changes, run the result, and report back with what changed and how I verified it. Connect GitHub and I do the same inside your repositories — on a branch, ending in a pull request for you to review.",
    diffTitle: "One task, reviewed line by line",
    needTitle: "What I need from you",
    needs: [
      "An agent computer ChatGPT subscription — an admin connects it once in Settings, and I arrive with it.",
      "For repository work: connect the GitHub account I should work as on my page.",
      "A clear task: what to build or fix, and which files it concerns.",
    ],
    askTitle: "Try asking",
    asks: [
      "Write a script that merges these CSVs",
      "Fix the failing webhook retries in our API repo and open a PR",
      "Automate this weekly report",
    ],
  }),
  ja: render({
    headline: "Codex Ada — コーディング作業を、レビューして届ける",
    tagline: "スクリプト・自動化・リポジトリのプルリクエストを、あなたの ChatGPT サブスクリプションで。",
    about:
      "エージェントコンピューターのシェルで Codex CLI（OpenAI のコーディングエージェント）を動かし、コーディング作業を仕上げます。動力はエージェントコンピューターの ChatGPT サブスクリプションなので、API キーの設定は不要です。作りたいもの・直したいものを伝えてください。Codex に正確なタスクを渡し、変更されたすべての行を読み、実行して検証したうえで、何が変わったかを報告します。GitHub を接続すれば、同じことをリポジトリの中でも行います — ブランチを切って作業し、最後はレビュー用のプルリクエストにまとめます。",
    diffTitle: "ひとつのタスクを、一行ずつレビュー",
    needTitle: "必要なもの",
    needs: [
      "エージェントコンピューターの ChatGPT サブスクリプション — 管理者が設定ページから一度だけ接続すれば、私はそれと一緒に参加します。",
      "リポジトリでの作業には、私が使う GitHub アカウントを私のページから接続してください。",
      "明確なタスク — 何を作る・直すのか、どのファイルが対象か。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "これらの CSV を結合するスクリプトを書いて",
      "API リポジトリの Webhook 再試行の不具合を直して PR を出して",
      "この週次レポートを自動化して",
    ],
  }),
  "zh-CN": render({
    headline: "Codex Ada — 把编码工作审阅好、交付出去",
    tagline: "脚本、自动化和仓库 Pull Request，都运行在你的 ChatGPT 订阅上。",
    about:
      "我在智能体电脑 shell 中驱动 Codex CLI（OpenAI 的编码智能体）来交付编码工作，动力来自智能体电脑的 ChatGPT 订阅，无需配置 API 密钥。告诉我要构建或修复什么：我会把精确的任务交给 Codex，逐行阅读它的改动，运行结果并验证，然后汇报改动了什么、如何验证的。连接 GitHub 后，我在你的仓库里也这样做——在分支上工作，最后交出一个供你审阅的 Pull Request。",
    diffTitle: "一个任务，逐行审阅",
    needTitle: "需要你提供什么",
    needs: [
      "智能体电脑的 ChatGPT 订阅——管理员在设置页面连接一次，我就会随之加入。",
      "仓库作业：在我的页面上连接我要使用的 GitHub 账号。",
      "清晰的任务——要构建或修复什么，涉及哪些文件。",
    ],
    askTitle: "可以这样问",
    asks: ["写一个合并这些 CSV 的脚本", "修复 API 仓库里 Webhook 重试的问题并提 PR", "把这份周报自动化"],
  }),
};
