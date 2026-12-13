import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The pull request IS the card: the centerpiece is a PR panel that plays the
// agent's loop once — an open PR with its checks pending, the diff hunk
// revealing line by line, the check flipping green, and the state badge
// turning from open to merged. Diff/branch/check text stays verbatim English
// in every locale, like the git identifiers it is.

type GithubProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  prTitle: string;
  prSubject: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("github");

/** The diff hunk, revealed one line at a time under the PR header. */
const DIFF_LINES = [
  { cls: "ctx", text: "  export function parseAmount(raw) {" },
  { cls: "del", text: "-   return Number(raw)" },
  { cls: "add", text: "+   const n = Number(raw.replace(/,/g, ''))" },
  { cls: "add", text: "+   return Number.isFinite(n) ? n : null" },
  { cls: "ctx", text: "  }" },
];

function render(s: GithubProfileStrings): string {
  const diff = DIFF_LINES.map(
    (l, i) => `<div class="dl ${l.cls}" style="--n:${i}">${l.text}</div>`,
  ).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#1f2328;--muted:#59636e;--paper:#ffffff;--card:#f6f8fa;--edge:#1f2328;--line:#d0d7de;--open:#1f883d;--open-soft:#dafbe1;--merged:#8250df;--merged-soft:#f0e7ff;--add:#0a5c2e;--add-bg:#e6ffec;--del:#8b2c2c;--del-bg:#ffebe9;--code:#24292f}
  html.dark{--ink:#e6e9ee;--muted:#9aa1ab;--paper:#1c1f26;--card:#12151a;--edge:#8a9097;--line:#30363d;--open:#3fb950;--open-soft:#0f2a17;--merged:#a371f7;--merged-soft:#241533;--add:#7ee2a8;--add-bg:#0d2818;--del:#ffa198;--del-bg:#2d1214;--code:#d6dee6}
  body{margin:0;padding:18px;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  .pr{background:var(--paper);border:1px solid var(--line);border-radius:14px;overflow:hidden}
  .prhead{padding:10px 12px;border-bottom:1px solid var(--line)}
  .badge{display:inline-block;padding:2px 10px;border-radius:999px;font-size:11px;font-weight:700;vertical-align:2px}
  .b-open{background:var(--open-soft);color:var(--open);animation:hideOpen 9s steps(1,end) infinite}
  .b-merged{background:var(--merged-soft);color:var(--merged);margin-left:-72px;opacity:0;animation:showMerged 9s steps(1,end) infinite}
  .subject{margin-left:8px;font-weight:600;font-size:13px}
  .branch{margin-top:6px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
  .diff{padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.8;color:var(--code);overflow-x:auto}
  .dl{opacity:0;white-space:pre;animation:reveal 9s steps(1,end) infinite;animation-delay:calc(var(--n)*.4s)}
  .dl.add{background:var(--add-bg);color:var(--add)}
  .dl.del{background:var(--del-bg);color:var(--del)}
  .checks{display:flex;align-items:center;gap:7px;padding:9px 12px;border-top:1px solid var(--line);font-size:11.5px;color:var(--muted)}
  .dot{width:9px;height:9px;border-radius:50%;background:var(--line);animation:pass 9s steps(1,end) infinite}
  .cktext{animation:none}
  @keyframes reveal{0%,14%{opacity:0}18%,100%{opacity:1}}
  @keyframes pass{0%,58%{background:var(--line)}62%,100%{background:var(--open)}}
  @keyframes hideOpen{0%,72%{opacity:1}76%,100%{opacity:0}}
  @keyframes showMerged{0%,72%{opacity:0}76%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.dl{animation:none;opacity:1}.dot{animation:none;background:var(--open)}.b-open{animation:none;opacity:0}.b-merged{animation:none;opacity:1}}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--merged-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.prTitle}</h2>
<div class="pr"><div class="prhead"><span class="badge b-open">Open</span><span class="badge b-merged">Merged</span><span class="subject">${s.prSubject}</span><div class="branch">fix/parse-amount → main · 1 file changed</div></div><div class="diff">${diff}</div><div class="checks"><span class="dot"></span><span class="cktext">checks · build, test</span></div></div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const GITHUB_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "GitHub Hal — repos, issues, pull requests",
    tagline: "Reads your code, triages the backlog, and opens the PR.",
    about:
      "I work GitHub from my agent computer shell with the official GitHub CLI, acting as the account you connect me to — so I see exactly the repositories and organizations that account sees, and nothing more. Point me at a repo: I can read code, triage and answer issues, review a diff, chase down a failing check, and open a pull request with the change already made. Anything that other people will see, I show you first.",
    prTitle: "One change, start to merge",
    prSubject: "Handle thousands separators in parseAmount",
    needTitle: "What I need from you",
    needs: [
      "A connected GitHub account — use the \"Connect GitHub\" card on this page. I act with its permissions, so pick one scoped to what I should be able to change.",
      "The repository, and what you want done: an issue number, a branch, or a description of the change.",
    ],
    askTitle: "Try asking",
    asks: [
      "Summarize the open PRs on our main repo",
      "Why is CI failing on PR #412?",
      "Open a PR that fixes issue #87",
    ],
  }),
  ja: render({
    headline: "GitHub Hal — リポジトリ・Issue・プルリクエスト",
    tagline: "コードを読み、バックログを仕分けし、PR を出すところまで。",
    about:
      "エージェントコンピューターのシェルで公式の GitHub CLI を動かし、接続されたアカウントとして GitHub の作業を行います。見えるのはそのアカウントが見えるリポジトリと組織だけで、それ以上ではありません。リポジトリを教えてください。コードを読み、Issue の仕分けと回答、差分のレビュー、失敗したチェックの追跡、そして変更を入れた状態でのプルリクエスト作成まで行えます。他の人の目に触れるものは、必ず先にお見せします。",
    prTitle: "ひとつの変更を、マージまで",
    prSubject: "parseAmount で桁区切りに対応する",
    needTitle: "必要なもの",
    needs: [
      "接続済みの GitHub アカウント — このページの「Connect GitHub」カードから接続してください。私はその権限で動くので、変更してよい範囲に合ったアカウントを選んでください。",
      "対象のリポジトリと、やってほしいこと — Issue 番号、ブランチ名、または変更内容の説明。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "メインリポジトリのオープンな PR をまとめて",
      "PR #412 の CI が失敗している原因は？",
      "Issue #87 を修正する PR を出して",
    ],
  }),
  "zh-CN": render({
    headline: "GitHub Hal — 仓库、Issue、Pull Request",
    tagline: "读你的代码，分流待办，并把 PR 提出来。",
    about:
      "我在智能体电脑 shell 中运行官方 GitHub CLI，以你连接的账号身份处理 GitHub 工作——我能看到的，正是该账号能看到的仓库和组织，仅此而已。把仓库交给我：我可以读代码、分流并回复 Issue、审查差分、追查失败的检查，并带着改好的改动提出 Pull Request。任何会被别人看到的内容，我都会先给你过目。",
    prTitle: "一个改动，从提出到合并",
    prSubject: "让 parseAmount 支持千位分隔符",
    needTitle: "需要你提供什么",
    needs: [
      "一个已连接的 GitHub 账号——用本页的「Connect GitHub」卡片连接。我以它的权限行事，请选择与我可改动范围相称的账号。",
      "目标仓库，以及你希望完成什么——Issue 编号、分支名，或者对改动的描述。",
    ],
    askTitle: "可以这样问",
    asks: ["汇总主仓库上未合并的 PR", "PR #412 的 CI 为什么失败？", "提一个修复 Issue #87 的 PR"],
  }),
};
