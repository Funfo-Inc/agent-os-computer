/**
 * The words on a live card, for a card the web app builds itself: the
 * Projects home's Project Manager dock folds a private chat run into the same
 * card a turn-engine reply carries (`card.ts`), so the two read alike.
 *
 * A turn-engine card is written by the agent computer
 * (apps/mastra-runtime/src/live-card.ts). This is a port of its step lines,
 * folding, status footer and language pick; `card-steps.test.ts` reads that
 * file and fails when the two drift apart.
 *
 * Pure and client-safe.
 */

export type CardLang = "en" | "ja" | "zh";

const KANA = /[぀-ヿ]/;
const HAN = /[一-鿿]/;
/** Common simplified characters modern Japanese never writes (們→们, 這→这, 発→发 …). */
export const ZH_ONLY = /[们这么说识别档处运题问吗呢吧还给让对时从过见进帮发谢请个为开关账单钱现认订该东车业务报确]/;

/** The language a piece of text is in, or null when it can't tell (kanji alone). */
export function detectCardLang(text: string | null | undefined): CardLang | null {
  if (!text) return null;
  if (KANA.test(text)) return "ja";
  if (ZH_ONLY.test(text)) return "zh";
  if (HAN.test(text)) return null;
  if (/[A-Za-z]{3}/.test(text)) return "en";
  return null;
}

/** The card language for an app locale (`en` / `ja` / `zh-CN`). */
export function cardLangForLocale(locale: string): CardLang {
  if (locale === "ja") return "ja";
  if (locale.startsWith("zh")) return "zh";
  return "en";
}

export const CARD_COPY: Record<CardLang, { working: string; stopped: string; steps: (n: number) => string; more: (n: number) => string }> = {
  en: {
    working: "Working on it…",
    stopped: "Stopped",
    steps: (n) => (n === 1 ? "1 step" : `${n} steps`),
    more: (n) => `+${n} more`,
  },
  ja: {
    working: "作業中…",
    stopped: "停止しました",
    steps: (n) => `${n} ステップ`,
    more: (n) => `ほか ${n} 件`,
  },
  zh: {
    working: "处理中…",
    stopped: "已停止",
    steps: (n) => `${n} 个步骤`,
    more: (n) => `另有 ${n} 项`,
  },
};

export function formatCardDuration(ms: number, lang: CardLang): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (lang === "en") return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
  const hour = lang === "ja" ? "時間" : "小时";
  return h ? `${h}${hour}${m}分` : m ? `${m}分${s}秒` : `${s}秒`;
}

/** Tools that never show as a step: their effect is on the card itself. A memory write shows. */
export const HIDDEN_STEPS = new Set(["progress_update", "reply_buttons", "show_qr"]);

type StepFamily = { test: RegExp; emoji: string } & Record<CardLang, string>;

/** What each kind of tool reads as. Words only, never arguments. */
export const STEP_FAMILIES: StepFamily[] = [
  { test: /(^|_)web_search$/, emoji: "🔎", en: "Searching the web", ja: "ウェブを検索", zh: "搜索网页" },
  { test: /^(exa_get_contents|gemini_url_context|web_fetch|fetch_url)$/, emoji: "🌐", en: "Reading a web page", ja: "ウェブページを確認", zh: "读取网页" },
  { test: /^browser_/, emoji: "🧭", en: "Using the browser", ja: "ブラウザを操作", zh: "操作浏览器" },
  { test: /^mastra_workspace_(execute_command|get_process_output|kill_process)$/, emoji: "💻", en: "Running a command", ja: "コマンドを実行", zh: "运行命令" },
  { test: /^mastra_workspace_(write_file|edit_file|ast_edit|delete|mkdir)$/, emoji: "✏️", en: "Editing files", ja: "ファイルを編集", zh: "编辑文件" },
  { test: /^mastra_workspace_/, emoji: "📄", en: "Reading files", ja: "ファイルを確認", zh: "查看文件" },
  { test: /^(skill|skill_read|skill_search|load_skill|search_skills)$/, emoji: "📘", en: "Reading a skill", ja: "スキルを確認", zh: "查看技能" },
  { test: /^updateWorkingMemory$/, emoji: "🧠", en: "Updating memory", ja: "メモリを更新", zh: "更新记忆" },
  { test: /^agent_run$/, emoji: "🤝", en: "Asking another agent", ja: "他のエージェントに依頼", zh: "请其他智能体协助" },
  { test: /^(table_[a-z_]+|data_table)$/, emoji: "📊", en: "Working with a table", ja: "テーブルを操作", zh: "处理表格" },
  { test: /^(task_[a-z_]+|write_todos|read_todos)$/, emoji: "🗂️", en: "Updating tasks", ja: "タスクを更新", zh: "更新任务" },
  { test: /^project_/, emoji: "📁", en: "Working in a project", ja: "プロジェクトを操作", zh: "处理项目" },
  { test: /^drive_/, emoji: "☁️", en: "Using Drive", ja: "ドライブを操作", zh: "使用云盘" },
  { test: /^html_link$/, emoji: "🔗", en: "Creating a page", ja: "ページを作成", zh: "创建页面" },
  { test: /^html_link_visibility$/, emoji: "🔗", en: "Changing who can open a page", ja: "ページの公開範囲を変更", zh: "更改页面的公开范围" },
  { test: /^file_link$/, emoji: "🔗", en: "Creating a file link", ja: "ファイルのリンクを作成", zh: "创建文件链接" },
  { test: /^chat_send_file$/, emoji: "📎", en: "Sending a file", ja: "ファイルを送信", zh: "发送文件" },
  { test: /^group_read$/, emoji: "💬", en: "Reading a group", ja: "グループを確認", zh: "查看群组" },
  { test: /^group_post$/, emoji: "💬", en: "Posting to a group", ja: "グループに投稿", zh: "发布到群组" },
  { test: /^project_chat_post$/, emoji: "💬", en: "Posting to a Project's chat", ja: "プロジェクトのチャットに投稿", zh: "发布到项目聊天" },
  { test: /^send_email$/, emoji: "✉️", en: "Sending an email", ja: "メールを送信", zh: "发送邮件" },
  { test: /^gpt_image_generate$/, emoji: "🎨", en: "Creating an image", ja: "画像を作成", zh: "生成图片" },
  { test: /^video_generate$/, emoji: "🎬", en: "Creating a video", ja: "動画を作成", zh: "生成视频" },
  { test: /^(video_edit|video_merge_audio|video_subtitle)$/, emoji: "✂️", en: "Editing a video", ja: "動画を編集", zh: "编辑视频" },
  { test: /^(gpt_ocr|zengin_ocr)$/, emoji: "🔍", en: "Reading a document", ja: "書類を読み取り", zh: "识别文档" },
  { test: /^transcribe_audio$/, emoji: "🎧", en: "Transcribing audio", ja: "音声を文字起こし", zh: "转写音频" },
  { test: /^transcribe_meeting$/, emoji: "🎙️", en: "Transcribing a meeting", ja: "会議を文字起こし", zh: "转写会议录音" },
  { test: /^voice_generate$/, emoji: "🔊", en: "Recording a voiceover", ja: "音声を収録", zh: "录制配音" },
  { test: /^voice_list$/, emoji: "🔊", en: "Finding a voice", ja: "声を探す", zh: "查找声音" },
  { test: /^music_generate$/, emoji: "🎵", en: "Composing background music", ja: "BGMを作成", zh: "生成背景音乐" },
];

const ACRONYMS = new Set(["api", "csv", "html", "json", "ocr", "pdf", "r2", "sql", "url"]);

/** `lark_message_search` → "Lark Message Search". */
function humanizeToolName(name: string): string {
  const stripped = name.replace(/^mastra_workspace_/, "").replace(/^mastra_/, "").trim();
  if (!stripped) return "Tool";
  return stripped
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => (ACRONYMS.has(part.toLowerCase()) ? part.toUpperCase() : part.replace(/^\w/, (c) => c.toUpperCase())))
    .join(" ");
}

/** The step line for a tool call, or null for a tool that never shows. */
export function stepLabel(toolName: string, lang: CardLang): string | null {
  if (!toolName || HIDDEN_STEPS.has(toolName)) return null;
  const family = STEP_FAMILIES.find((f) => f.test.test(toolName));
  return family ? `${family.emoji} ${family[lang]}` : `⚙️ ${humanizeToolName(toolName)}`;
}

export const VISIBLE_STEPS = 6;

/** Runs of the same step fold into "×3"; only the latest few show. */
export function compactSteps(steps: { label: string; error?: boolean }[], lang: CardLang): string[] {
  const runs: { label: string; n: number }[] = [];
  for (const step of steps) {
    const label = step.error ? `${step.label} ⚠️` : step.label;
    const last = runs[runs.length - 1];
    if (last && last.label === label) last.n += 1;
    else runs.push({ label, n: 1 });
  }
  const lines = runs.map(({ label, n }) => (n > 1 ? `${label} ×${n}` : label));
  if (lines.length <= VISIBLE_STEPS) return lines;
  return [CARD_COPY[lang].more(lines.length - VISIBLE_STEPS), ...lines.slice(-VISIBLE_STEPS)];
}

/**
 * The finished card's status line: "✓ 4 steps · 38s", "⏹ Stopped · 1 step ·
 * 12s". Without a known duration the time is left off.
 */
export function cardFooter(
  input: { outcome: "done" | "stopped" | "failed"; steps: number; durationMs: number | null },
  lang: CardLang,
): string | null {
  const copy = CARD_COPY[lang];
  const parts: string[] = [];
  if (input.outcome === "stopped") parts.push(`⏹ ${copy.stopped}`);
  if (input.steps > 0) parts.push(`${input.outcome === "done" ? "✓ " : ""}${copy.steps(input.steps)}`);
  if (input.durationMs !== null && (input.steps > 0 || input.outcome !== "done")) {
    parts.push(formatCardDuration(input.durationMs, lang));
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
