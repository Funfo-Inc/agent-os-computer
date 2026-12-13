/**
 * Pick which renderer to use for a workspace file. Per-format renderer
 * modules are loaded lazily by `viewer.tsx` so the chat-tree's first paint
 * doesn't carry the weight of docx-preview / SheetJS / shiki — only the
 * user-opened file's renderer is fetched. (PDFs use the browser's
 * built-in viewer via an `<iframe>` and require no JS payload.)
 *
 * Dispatch order:
 *   1. MIME `contentType` from the server (canonical, kept in sync with
 *      the inline/download `Content-Type` header).
 *   2. File extension as a fallback when MIME wasn't supplied or doesn't
 *      match anything we know how to render.
 *
 * Anything we can't render in-browser falls back to `"fallback"`, which
 * just shows file metadata and a Download button so the user can hand the
 * bytes off to a native viewer.
 */
import {
  PDF_RENDERABLE_EXTENSIONS,
  PDF_RENDERABLE_MIMES,
} from "@/lib/api/workspace-file-formats";

export type RendererKind =
  | "pdf"
  /**
   * Convertible office formats — slide decks and the legacy binary/OpenDocument
   * families. There is no in-browser renderer for these worth shipping, so the
   * runtime converts them to PDF with LibreOffice and the browser's native PDF
   * viewer draws the result. Only surfaces where a conversion endpoint exists
   * (the agent workspace) render it; everywhere else (Drive, chat attachments)
   * it degrades to the download panel — see `file-viewer-core.tsx`.
   */
  | "office-pdf"
  | "docx"
  | "sheet"
  | "markdown"
  | "html"
  | "code"
  | "image"
  | "video"
  | "audio"
  | "fallback";

export function pickRenderer(input: {
  name: string;
  path: string;
  contentType?: string | null;
}): RendererKind {
  const mime = (input.contentType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  const ext = extOf(input.name) || extOf(input.path);

  if (mime === "application/pdf" || ext === "pdf") return "pdf";

  if (
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext === "docx"
  ) {
    return "docx";
  }

  // Checked before `sheet`/`code` so `.doc` and `.rtf` don't fall through to a
  // source dump. The format list is shared with the server-side converter so the
  // two can't disagree about what is convertible.
  if (PDF_RENDERABLE_MIMES.has(mime) || PDF_RENDERABLE_EXTENSIONS.has(ext)) {
    return "office-pdf";
  }

  if (
    mime ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel" ||
    mime === "text/csv" ||
    mime === "text/tab-separated-values" ||
    ext === "xlsx" ||
    ext === "xls" ||
    ext === "csv" ||
    ext === "tsv"
  ) {
    return "sheet";
  }

  if (mime === "text/markdown" || ext === "md" || ext === "markdown") {
    return "markdown";
  }

  // HTML gets a dedicated renderer that renders the document (in a sandboxed
  // iframe) with a toggle to the highlighted source. Matched before the
  // `code` branch below, which `text/html` + `.html`/`.htm` would otherwise
  // claim and show only as source.
  if (mime === "text/html" || ext === "html" || ext === "htm") {
    return "html";
  }

  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) return "image";
  if (mime.startsWith("video/") || VIDEO_EXTS.has(ext)) return "video";
  if (mime.startsWith("audio/") || AUDIO_EXTS.has(ext)) return "audio";

  if (CODE_EXTS.has(ext) || mime.startsWith("text/") || JSON_LIKE_MIMES.has(mime)) {
    return "code";
  }

  return "fallback";
}

/**
 * Map our renderer extensions to shiki language ids. shiki is happy to
 * highlight ~150 langs but bundling them all bloats the lazy chunk, so we
 * load a tight set on first code-preview open and fall back to `text` for
 * anything off-list. Add to this map as new file types appear; the cost is
 * a few KB of grammar per lang.
 */
export function shikiLangForExtension(name: string, path: string): string {
  const ext = extOf(name) || extOf(path);
  return SHIKI_LANG_BY_EXT[ext] ?? "text";
}

function extOf(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return "";
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === trimmed.length - 1) return "";
  return trimmed.slice(lastDot + 1);
}

const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
  "avif",
  "heic",
]);

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv", "m4v"]);

const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "m4a", "flac", "aac"]);

const CODE_EXTS = new Set([
  "txt",
  "log",
  "ini",
  "env",
  "json",
  "jsonc",
  "yaml",
  "yml",
  "toml",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "fish",
  "sql",
  "graphql",
  "gql",
  "dockerfile",
  "lua",
  "r",
  "tex",
  "vue",
  "svelte",
]);

const JSON_LIKE_MIMES = new Set([
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/sql",
]);

const SHIKI_LANG_BY_EXT: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  tsx: "tsx",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "shell",
  sql: "sql",
  json: "json",
  jsonc: "jsonc",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  graphql: "graphql",
  gql: "graphql",
  dockerfile: "docker",
  lua: "lua",
  r: "r",
  tex: "tex",
  vue: "vue",
  svelte: "svelte",
  txt: "text",
  log: "text",
  ini: "ini",
  env: "shellscript",
};
