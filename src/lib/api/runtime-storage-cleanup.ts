// The removal half of the cleanup dialog. The route refuses any path that
// isn't, by its shape, something that can be fetched again (see
// `cleanupPathKind`); this script then checks on the agent computer what is
// really there, and removes a path only when every check still holds:
//
//  - the path is reached without a link anywhere on it (its files live there),
//  - nothing was written in its chat in the last hour,
//  - a copy is still a plain file of its original's size in Drive, a browser
//    folder still has Playwright's marker, a download is still a folder.
//
// A path that fails a check is kept and reported, so the dialog can say so.

import { RECENT_CHAT_MINUTES, type CleanupKind } from "@/lib/api/runtime-storage-inspect";

export type RemovalEntry = {
  kind: CleanupKind;
  /** Volume-relative path to remove. */
  path: string;
  /** Volume-relative chat folder the path is in. */
  chatFolder: string;
  /** For a copy: its original's size in Drive. */
  expectedBytes: number | null;
};

export type KeptReason = "missing" | "link" | "recent" | "changed" | "original" | "failed";

export type RemovalReport = { removed: string[]; kept: { path: string; reason: KeptReason }[] };

/** Single-quote a string for safe interpolation into a /bin/sh command. */
export function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const REMOVE_SAFE_FUNCTION = [
  'ROOT_REAL="$(readlink -f -- "$ROOT")"',
  'path64() { printf "%s" "$1" | base64 | tr -d "\\n"; }',
  'kept() { printf "KEPT64\\t%s\\t%s\\n" "$1" "$(path64 "$2")"; }',
  // Whether a chat was written in the last hour, asked of every chat BEFORE
  // anything is removed: a removal writes to its chat folder, which would
  // otherwise make the chat look busy to the next path in it.
  `chat_busy() { if [ -n "$(find "$ROOT/$1" -mmin -${RECENT_CHAT_MINUTES} -print -quit 2>/dev/null)" ]; then echo 1; else echo 0; fi; }`,
  "remove_safe() {",
  '  kind="$1"; rel="$2"; size="$3"; busy="$4"; abs="$ROOT/$rel"',
  '  if [ ! -e "$abs" ] && [ ! -L "$abs" ]; then kept missing "$rel"; return; fi',
  '  [ "$(readlink -f -- "$abs")" = "$ROOT_REAL/$rel" ] || { kept link "$rel"; return; }',
  '  [ "$busy" = 0 ] || { kept recent "$rel"; return; }',
  '  case "$kind" in',
  "    attachment-copies)",
  '      [ -f "$abs" ] && [ "$(stat -c %s -- "$abs" 2>/dev/null)" = "$size" ] || { kept changed "$rel"; return; }',
  '      rm -f -- "$abs" && rmdir -- "${abs%/*}" 2>/dev/null ;;',
  "    browser)",
  '      [ -d "$abs" ] && [ -f "$abs/INSTALLATION_COMPLETE" ] || { kept changed "$rel"; return; }',
  '      rm -rf -- "$abs" ;;',
  "    packages|npm-cache)",
  '      [ -d "$abs" ] || { kept changed "$rel"; return; }',
  '      rm -rf -- "$abs" ;;',
  '    *) kept changed "$rel"; return ;;',
  "  esac",
  '  if [ -e "$abs" ] || [ -L "$abs" ]; then kept failed "$rel"; else printf "REMOVED64\\t%s\\n" "$(path64 "$rel")"; fi',
  "}",
];

/** Shell lines that remove each entry only if it is still safe to (needs `ROOT` set). */
export function removalScriptLines(entries: RemovalEntry[]): string[] {
  if (entries.length === 0) return [];
  const chats = [...new Set(entries.map((entry) => entry.chatFolder))];
  return [
    ...REMOVE_SAFE_FUNCTION,
    ...chats.map((chat, i) => `busy_${i}="$(chat_busy ${shQuote(chat)})"`),
    ...entries.map((entry) =>
      [
        "remove_safe",
        shQuote(entry.kind),
        shQuote(entry.path),
        shQuote(entry.expectedBytes == null ? "" : String(entry.expectedBytes)),
        `"$busy_${chats.indexOf(entry.chatFolder)}"`,
      ].join(" "),
    ),
  ];
}

const KEPT_REASONS = new Set<KeptReason>(["missing", "link", "recent", "changed", "original", "failed"]);

export function parseRemovalReport(stdout: string): RemovalReport {
  const report: RemovalReport = { removed: [], kept: [] };
  for (const raw of stdout.split("\n")) {
    const parts = raw.replace(/\r$/, "").split("\t");
    if (parts[0] === "REMOVED64") {
      const path = decode(parts[1]);
      if (path) report.removed.push(path);
    } else if (parts[0] === "KEPT64") {
      const reason = parts[1] as KeptReason;
      const path = decode(parts[2]);
      if (path && KEPT_REASONS.has(reason)) report.kept.push({ path, reason });
    }
  }
  return report;
}

function decode(encoded: string | undefined): string | null {
  if (!encoded) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(encoded.trim(), "base64")) || null;
  } catch {
    return null;
  }
}
