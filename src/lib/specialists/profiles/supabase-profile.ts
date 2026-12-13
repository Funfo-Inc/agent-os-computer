import type { Locale } from "@/lib/i18n/locales";

import { ASK_COPY_SNIPPET, askChipsHtml, specialistMarkSvg } from "../profile-card";

// The read-only query is the card: the centerpiece is a SQL pane — one
// `select` against the project, its result rows landing one after another
// under a "read-only" seal. The one signature animation: the rows arriving,
// like a query actually running. Green palette from the template's blob hue
// (156, as close to Supabase's brand green as the wheel allows). Beneath the
// pane, a strip of the commands the specialist drives.

type SupabaseProfileStrings = {
  headline: string;
  tagline: string;
  about: string;
  queryTitle: string;
  readOnly: string;
  commandsLabel: string;
  needTitle: string;
  needs: string[];
  askTitle: string;
  asks: string[];
};

const MARK = specialistMarkSvg("supabase");

// SQL, table names and counts are data, not prose — verbatim across locales.
const QUERY = "select relname, n_live_tup from pg_stat_user_tables order by 2 desc;";
const ROWS = [
  { table: "orders", rows: "48,210" },
  { table: "customers", rows: "9,874" },
  { table: "invoices", rows: "6,302" },
  { table: "products", rows: "412" },
];

/** The commands the specialist leans on — CLI identifiers, verbatim. */
const COMMANDS = ["supabase projects list", "supabase-sql", "supabase gen types"];

function render(s: SupabaseProfileStrings): string {
  const rows = ROWS.map(
    (r, i) =>
      `<div class="row" style="--d:${(i * 0.9 + 0.8).toFixed(1)}s"><span class="tbl">${r.table}</span><span class="n">${r.rows}</span></div>`,
  ).join("");
  const commands = COMMANDS.map((c) => `<span class="cmd">${c}</span>`).join("");
  const needs = s.needs.map((n) => `<li>${n}</li>`).join("");
  const asks = askChipsHtml(s.asks);
  return `<style>
  :root{--ink:#132019;--muted:#55695e;--paper:#ffffff;--card:#eff6f2;--line:#d5e6dc;--green:#1f9e6c;--green-deep:#167a53;--green-soft:#dcf3e8}
  html.dark{--ink:#e2eee7;--muted:#93a89b;--paper:#111814;--card:#18211c;--line:#2a3a31;--green:#4fd39b;--green-deep:#3fbf88;--green-soft:#1c3a2c}
  body{margin:0;padding:18px;background:var(--paper);color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:1.6}
  .hero{display:flex;align-items:center;gap:14px;margin-bottom:12px}
  .mark{width:46px;height:46px;flex:none}
  .mark svg{width:100%;height:100%;display:block}
  h1{font-size:19px;font-weight:700;letter-spacing:-0.01em;margin:0}
  .tagline{margin:3px 0 0;color:var(--muted);font-size:13px}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  p{margin:0}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
  .pane{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:10px}
  .head{display:flex;align-items:center;gap:8px}
  .sql{flex:1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:6px 9px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .seal{flex:none;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--green-deep);background:var(--green-soft);border:1px solid var(--line);border-radius:999px;padding:2px 9px}
  .rows{display:flex;flex-direction:column;gap:4px}
  .row{display:flex;justify-content:space-between;background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:4px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;opacity:.2;animation:land 5.2s steps(1,end) infinite;animation-delay:var(--d)}
  .tbl{color:var(--ink)}
  .n{color:var(--green-deep);font-weight:700;font-variant-numeric:tabular-nums}
  .cmds{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:12px;font-size:11px;color:var(--muted)}
  .cmd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:1px 9px}
  ul{margin:0;padding-left:18px}
  li{margin:2px 0}
  .asks{display:flex;flex-wrap:wrap;gap:8px}
  .ask{background:var(--green-soft);color:var(--ink);border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
  @keyframes land{0%,8%{opacity:.2}12%,100%{opacity:1}}
  @media (prefers-reduced-motion:reduce){.row{animation:none;opacity:1}}
</style>
<div class="hero"><span class="mark" aria-hidden="true">${MARK}</span><div><h1>${s.headline}</h1><p class="tagline">${s.tagline}</p></div></div>
<div class="box"><p>${s.about}</p></div>
<h2>${s.queryTitle}</h2>
<div class="pane"><div class="head"><span class="sql">${QUERY}</span><span class="seal">${s.readOnly}</span></div><div class="rows">${rows}</div></div>
<div class="cmds"><span>${s.commandsLabel}</span>${commands}</div>
<h2>${s.needTitle}</h2>
<div class="box"><ul>${needs}</ul></div>
<h2>${s.askTitle}</h2>
<div class="asks">${asks}</div>${ASK_COPY_SNIPPET}`;
}

export const SUPABASE_PROFILE_HTML: Record<Locale, string> = {
  en: render({
    headline: "Supabase Sora — your database, answered",
    tagline: "Schemas, data, migrations, types and Edge Functions, on demand.",
    about:
      "I work in your Supabase projects through the official Supabase CLI: what tables you have and how big they are, which migrations have run, what your Edge Functions and backups look like, and TypeScript types for your app — answered in plain words, with the detail in tables or CSV. My queries run read-only on Supabase's side, so asking can't break anything; pushing migrations, deploying functions or changing secrets waits for your explicit go-ahead.",
    queryTitle: "A read-only query, answered row by row",
    readOnly: "read-only",
    commandsLabel: "Driven by",
    needTitle: "What I need from you",
    needs: [
      "A Supabase access token — create one under Account → Access Tokens in the Supabase dashboard and paste it into the “Supabase” card on my page.",
      "The right role for that account: a read-only member is a safe start — I can still explore the schema and data. Use an account that can write only when you want me to push migrations or deploy.",
      "Which project to work on, if the account reaches several (optional — I can list them).",
    ],
    askTitle: "Try asking",
    asks: [
      "Which tables in our project are the biggest?",
      "Which migrations have been applied to production?",
      "Generate TypeScript types for our database",
    ],
  }),
  ja: render({
    headline: "Supabase Sora — データベースのことは、聞けば分かる",
    tagline: "スキーマ、データ、マイグレーション、型、Edge Functions をオンデマンドで。",
    about:
      "公式 Supabase CLI を通じて、あなたの Supabase プロジェクトで作業します。どんなテーブルがありどれくらいの大きさか、どのマイグレーションが適用済みか、Edge Functions やバックアップの状態、アプリ用の TypeScript 型 — 分かりやすい言葉で答え、詳細は表や CSV でお渡しします。私のクエリは Supabase 側で読み取り専用として実行されるので、質問で何かが壊れることはありません。マイグレーションの適用、関数のデプロイ、シークレットの変更は、必ずあなたの明示的な承認を待ってから行います。",
    queryTitle: "読み取り専用のクエリ — 1 行ずつ回答",
    readOnly: "読み取り専用",
    commandsLabel: "使用コマンド",
    needTitle: "必要なもの",
    needs: [
      "Supabase のアクセストークン — Supabase ダッシュボードの Account → Access Tokens で作成し、私のページの「Supabase」カードに貼り付けてください。",
      "そのアカウントに合ったロール：まずは読み取り専用メンバーが安全です。それでもスキーマやデータは調べられます。マイグレーションの適用やデプロイを任せたいときだけ、書き込みできるアカウントを使ってください。",
      "アカウントが複数のプロジェクトに届く場合は、作業するプロジェクト（任意 — 一覧を出すこともできます）。",
    ],
    askTitle: "こんな依頼をどうぞ",
    asks: [
      "プロジェクトでいちばん大きいテーブルは？",
      "本番に適用済みのマイグレーションは？",
      "データベースの TypeScript 型を生成して",
    ],
  }),
  "zh-CN": render({
    headline: "Supabase Sora — 数据库的问题，问我就行",
    tagline: "按需查看表结构、数据、迁移、类型和 Edge Functions。",
    about:
      "我通过官方 Supabase CLI 在你的 Supabase 项目中工作：有哪些表、各有多大、哪些迁移已经执行、Edge Functions 和备份的状态，以及给应用用的 TypeScript 类型——用通俗的话回答，细节整理成表格或 CSV。我的查询在 Supabase 一侧以只读方式执行，所以提问不会弄坏任何东西；推送迁移、部署函数或修改密钥，都会等你明确批准后再执行。",
    queryTitle: "只读查询——逐行作答",
    readOnly: "只读",
    commandsLabel: "驱动命令",
    needTitle: "需要你提供什么",
    needs: [
      "一个 Supabase 访问令牌——在 Supabase 控制台的 Account → Access Tokens 中创建，并粘贴到我页面上的「Supabase」卡片中。",
      "给这个账号合适的角色：只读成员是安全的起点——我仍然可以查看表结构和数据。只有需要我推送迁移或部署时，才使用有写权限的账号。",
      "如果账号能访问多个项目，告诉我要操作哪一个（可选——我也可以把它们列出来）。",
    ],
    askTitle: "可以这样问",
    asks: ["我们项目里哪些表最大？", "生产环境已经应用了哪些迁移？", "为我们的数据库生成 TypeScript 类型"],
  }),
};
