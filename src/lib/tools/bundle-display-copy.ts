import type { Locale } from "@/lib/i18n/locales";

import type { ToolDisplayCopy } from "./display-copy";

type LocalizedBundleCopy = Record<Locale, ToolDisplayCopy>;

function copy(en: [string, string], ja: [string, string], zh: [string, string]): LocalizedBundleCopy {
  return {
    en: { label: en[0], description: en[1] },
    ja: { label: ja[0], description: ja[1] },
    "zh-CN": { label: zh[0], description: zh[1] },
  };
}

/**
 * Display copy for the tool bundles the agent computer reports
 * (apps/mastra-runtime/src/bundles.ts), keyed by bundle id like
 * `TOOL_DISPLAY_COPY` is by tool id. The runtime owns which bundles exist and
 * what is in them; this owns how they read. A test holds every runtime bundle
 * to an entry here.
 */
export const BUNDLE_DISPLAY_COPY: Readonly<Record<string, LocalizedBundleCopy>> = {
  browser: copy(
    ["Browser", "Drive a real web browser: open pages, click, type, sign in, take screenshots, download and upload files."],
    ["ブラウザー", "実際の Web ブラウザーを操作します。ページを開く、クリック、入力、サインイン、スクリーンショット、ファイルのダウンロードとアップロード。"],
    ["浏览器", "操作真实的网页浏览器：打开页面、点击、输入、登录、截图、下载和上传文件。"],
  ),
  note: copy(
    ["note", "Write, publish and report on articles on note.com through the browser."],
    ["note", "ブラウザーで note.com の記事を書き、公開し、反応をまとめます。"],
    ["note", "通过浏览器在 note.com 上撰写、发布文章并汇报数据。"],
  ),
  "google-workspace": copy(
    ["Google Workspace", "Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Contacts and Forms through the gws CLI."],
    ["Google Workspace", "gws CLI で Gmail、カレンダー、ドライブ、ドキュメント、スプレッドシート、スライド、ToDo リスト、連絡先、フォームを扱います。"],
    ["Google Workspace", "通过 gws CLI 使用 Gmail、日历、云端硬盘、文档、表格、幻灯片、任务、通讯录和表单。"],
  ),
  lark: copy(
    ["Lark", "Sign the agent in to Lark (Feishu) and use the Lark CLI."],
    ["Lark", "エージェントを Lark（Feishu）にサインインさせ、Lark CLI を使えるようにします。"],
    ["Lark", "让智能体登录 Lark（Feishu）并使用 Lark CLI。"],
  ),
  github: copy(
    ["GitHub", "Work on GitHub repositories, issues and pull requests, and clone repos into the workspace."],
    ["GitHub", "GitHub のリポジトリ、Issue、プルリクエストを扱い、リポジトリをワークスペースに clone します。"],
    ["GitHub", "处理 GitHub 仓库、Issue 和拉取请求，并把仓库克隆到工作区。"],
  ),
  "claude-code": copy(
    ["Claude Code", "Run Claude Code on the agent computer for coding work."],
    ["Claude Code", "エージェントコンピューターで Claude Code を動かし、コーディング作業をします。"],
    ["Claude Code", "在智能体电脑上运行 Claude Code 完成编程工作。"],
  ),
  codex: copy(
    ["Codex", "Run Codex on the agent computer for coding work."],
    ["Codex", "エージェントコンピューターで Codex を動かし、コーディング作業をします。"],
    ["Codex", "在智能体电脑上运行 Codex 完成编程工作。"],
  ),
  salesforce: copy(
    ["Salesforce", "Query and export Salesforce data through the sf CLI."],
    ["Salesforce", "sf CLI で Salesforce のデータを検索し、書き出します。"],
    ["Salesforce", "通过 sf CLI 查询并导出 Salesforce 数据。"],
  ),
  aws: copy(
    ["AWS", "Work with AWS through the aws CLI."],
    ["AWS", "aws CLI で AWS を操作します。"],
    ["AWS", "通过 aws CLI 操作 AWS。"],
  ),
  supabase: copy(
    ["Supabase", "Work with Supabase projects through the supabase CLI."],
    ["Supabase", "supabase CLI で Supabase のプロジェクトを操作します。"],
    ["Supabase", "通过 supabase CLI 操作 Supabase 项目。"],
  ),
  vercel: copy(
    ["Vercel", "Work with Vercel projects through the vercel CLI."],
    ["Vercel", "vercel CLI で Vercel のプロジェクトを操作します。"],
    ["Vercel", "通过 vercel CLI 操作 Vercel 项目。"],
  ),
  cloudflare: copy(
    ["Cloudflare", "Work with Cloudflare Workers through the wrangler CLI."],
    ["Cloudflare", "wrangler CLI で Cloudflare Workers を操作します。"],
    ["Cloudflare", "通过 wrangler CLI 操作 Cloudflare Workers。"],
  ),
  freee: copy(
    ["freee", "Work in freee accounting, HR and invoicing, and upload receipts."],
    ["freee", "freee の会計・人事労務・請求書を扱い、領収書をアップロードします。"],
    ["freee", "处理 freee 会计、人事和发票，并上传收据。"],
  ),
  "google-ads": copy(
    ["Google Ads", "Report on Google Ads accounts and make the changes people confirm."],
    ["Google 広告", "Google 広告のアカウントをレポートし、確認された変更を行います。"],
    ["Google Ads", "汇报 Google Ads 账户，并执行确认过的更改。"],
  ),
  "google-analytics": copy(
    [
      "Google Analytics & Search Console",
      "Read Google Analytics reports and Search Console search data, without changing anything.",
    ],
    [
      "Google アナリティクスと Search Console",
      "Google アナリティクスのレポートと Search Console の検索データを、何も変えずに読み取ります。",
    ],
    ["Google Analytics 和 Search Console", "读取 Google Analytics 报告和 Search Console 搜索数据，不做任何更改。"],
  ),
  "google-app-setup": copy(
    [
      "Google Cloud project setup",
      "Walk someone through setting up the agent computer's own Google Cloud project, one step at a time.",
    ],
    [
      "Google Cloud プロジェクトの設定",
      "エージェントコンピューター自身の Google Cloud プロジェクトを設定する手順を、1 ステップずつ案内します。",
    ],
    ["Google Cloud 项目设置", "一步一步引导对方设置智能体电脑自己的 Google Cloud 项目。"],
  ),
  "web-search": copy(
    ["Web search (Exa)", "Search the web and read the pages it finds."],
    ["Web 検索（Exa）", "Web を検索し、見つかったページを読みます。"],
    ["网页搜索（Exa）", "搜索网页并阅读找到的页面。"],
  ),
  "deep-research": copy(
    ["Deep research", "Research a question across many sources and write up the findings."],
    ["ディープリサーチ", "多くの情報源にあたって調べ、結果をまとめます。"],
    ["深度研究", "跨多个来源研究一个问题并整理结论。"],
  ),
  zengin: copy(
    ["Zengin bank transfers", "Read transfer lists and build 全銀 bank-transfer files."],
    ["全銀振込", "振込リストを読み取り、全銀フォーマットの振込データを作ります。"],
    ["全银转账", "读取转账清单并生成全银格式的转账文件。"],
  ),
  "meeting-minutes": copy(
    ["Meeting minutes", "Turn a meeting recording into minutes: transcript with speakers, decisions and action items."],
    ["議事録", "会議の録音から、話者つきの文字起こし、決定事項、ToDo をまとめた議事録を作ります。"],
    ["会议纪要", "把会议录音整理成纪要：区分说话人的文字稿、决议事项和待办事项。"],
  ),
  "video-editing": copy(
    ["Video editing", "Trim, join, crop, subtitle and add narration to video clips."],
    ["動画編集", "動画クリップのカット、結合、切り抜き、字幕、ナレーション追加をします。"],
    ["视频剪辑", "对视频片段进行剪切、拼接、裁剪、加字幕和配音。"],
  ),
  "voice-production": copy(
    ["Voice and audio", "Voice scripts with a chosen voice: narration, podcasts, briefings, audio for video."],
    ["音声制作", "選んだ声で原稿を読み上げます。ナレーション、ポッドキャスト、報告、動画の音声に。"],
    ["音频制作", "用选定的声音朗读文稿：旁白、播客、简报和视频配音。"],
  ),
  "video-generation": copy(
    ["Video generation", "Generate video clips from a prompt, then edit them."],
    ["動画生成", "プロンプトから動画クリップを生成し、編集します。"],
    ["视频生成", "根据提示词生成视频片段并进行剪辑。"],
  ),
  office: copy(
    ["Office documents", "Read and write Word, Excel and PowerPoint files."],
    ["Office 文書", "Word、Excel、PowerPoint のファイルを読み書きします。"],
    ["Office 文档", "读写 Word、Excel 和 PowerPoint 文件。"],
  ),
  x: copy(
    ["X", "Post on X, read mentions and DMs, and reply."],
    ["X", "X に投稿し、メンションや DM を読み、返信します。"],
    ["X", "在 X 上发帖、阅读提及和私信并回复。"],
  ),
  facebook: copy(
    ["Facebook", "Post on a Facebook Page, read its posts and comments, reply, and keep the Page's info and pictures up to date."],
    ["Facebook", "Facebook ページに投稿し、投稿とコメントを読んで返信し、ページの情報や画像を最新に保ちます。"],
    ["Facebook", "在 Facebook 主页上发帖，阅读帖子和评论并回复，并保持主页信息和图片为最新。"],
  ),
  instagram: copy(
    ["Instagram", "Post photos, carousels, reels and stories on an Instagram professional account, read its comments and direct messages, and answer them after a person approves."],
    ["Instagram", "Instagram のプロアカウントに写真・カルーセル・リール・ストーリーズを投稿し、コメントやダイレクトメッセージを読んで、人の承認後に返信します。"],
    ["Instagram", "在 Instagram 专业账号上发布照片、轮播、Reels 和快拍，阅读评论和私信，并在人批准后回复。"],
  ),
  "meta-ads": copy(
    ["Meta Ads", "Report on Facebook and Instagram ads through Meta's own ads tools, and make the changes people agree to."],
    ["Meta 広告", "Meta 公式の広告ツールで Facebook と Instagram の広告をレポートし、同意された変更を行います。"],
    ["Meta 广告", "通过 Meta 官方的广告工具汇报 Facebook 和 Instagram 广告，并执行大家同意的更改。"],
  ),
  "mf-expense": copy(
    ["Money Forward Cloud Expense", "Expense lines, receipts, reports and approvals in Money Forward クラウド経費."],
    ["マネーフォワード クラウド経費", "マネーフォワード クラウド経費の経費明細・領収書・申請・承認を扱います。"],
    ["Money Forward 云报销", "处理 Money Forward クラウド経費中的报销明细、收据、申请和审批。"],
  ),
  linkedin: copy(
    ["LinkedIn", "Post on a LinkedIn profile and manage those posts."],
    ["LinkedIn", "LinkedIn のプロフィールに投稿し、その投稿を管理します。"],
    ["LinkedIn", "在 LinkedIn 个人主页发帖并管理这些帖子。"],
  ),
  youtube: copy(
    ["YouTube", "Upload and manage videos on a YouTube channel, answer comments and read analytics."],
    ["YouTube", "YouTube チャンネルに動画をアップロード・管理し、コメントに返信し、アナリティクスを読みます。"],
    ["YouTube", "在 YouTube 频道上传和管理视频、回复评论并查看数据分析。"],
  ),
  tiktok: copy(
    ["TikTok", "Post videos to TikTok and check how they did."],
    ["TikTok", "TikTok に動画を投稿し、反応を確認します。"],
    ["TikTok", "向 TikTok 发布视频并查看表现。"],
  ),
  slack: copy(
    ["Slack", "Search, read and post in a Slack workspace."],
    ["Slack", "Slack ワークスペースで検索・閲覧・投稿します。"],
    ["Slack", "在 Slack 工作区中搜索、阅读和发帖。"],
  ),
  line: copy(
    ["LINE", "Run a LINE Official Account: messages, followers, rich menu, reply buttons and stats."],
    ["LINE", "LINE 公式アカウントを運用します。メッセージ、友だち、リッチメニュー、返信ボタン、統計。"],
    ["LINE", "运营 LINE 官方账号：消息、好友、图文菜单、回复按钮和统计。"],
  ),
  "google-business-profile": copy(
    [
      "Google Business Profile",
      "Run a business's Google Business Profile: reviews and replies, posts, photos, the listing's details and its performance numbers.",
    ],
    ["Google ビジネス プロフィール", "店舗の Google ビジネス プロフィールを運用します。クチコミと返信、投稿、写真、店舗情報、実績の数字。"],
    ["Google 商家资料", "运营商家的 Google 商家资料：评价与回复、帖子、照片、商家信息和效果数据。"],
  ),
};

/** A bundle's label and description in `locale`; the runtime's English copy for an id this app doesn't know yet. */
export function bundleDisplayCopy(
  id: string,
  locale: Locale,
  fallback?: Partial<ToolDisplayCopy>,
): ToolDisplayCopy {
  const known = BUNDLE_DISPLAY_COPY[id]?.[locale];
  if (known) return known;
  return { label: fallback?.label || id, description: fallback?.description || "" };
}
