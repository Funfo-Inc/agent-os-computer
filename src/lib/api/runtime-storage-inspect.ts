// What the "Clean up local storage" dialog may offer, and what the cleanup
// route may delete: only things that can be fetched again.
//
//  - "attachment-copies": the copy of a chat attachment the agent computer
//    keeps in the chat's folder (`attachments/<file id>/<name>`, written by
//    the runtime's attachment staging) while the original is still in Drive,
//    ready and not in the trash, at the same size. The next message in that
//    chat downloads it again.
//  - "packages" (`node_modules`), "npm-cache" (npm's `_cacache`) and
//    "browser" (a browser Playwright downloaded, marked by its
//    `INSTALLATION_COMPLETE` file): downloads an agent's commands made, which
//    those commands fetch again.
//
// Everything else stays: whole chat folders, files an agent made (they may
// exist nowhere else), and the volume's tooling and stores. A person removes
// an agent's file from that chat's Files panel, where they can see it.
//
// Only inside chat folders (`agents/<agent>/users/<person>/workspace/<chat>/`),
// and only in chats nothing was written to in the last hour: a chat in use may
// be reading these files right now.

/** How many rows the dialog shows. */
const MAX_ITEMS = 60;
/** Rows smaller than this aren't worth a checkbox. */
const MIN_ITEM_BYTES = 1024 ** 2;
/** A chat written to this recently is left alone. Shared with the shell. */
export const RECENT_CHAT_MINUTES = 60;

export type CleanupKind = "attachment-copies" | "packages" | "npm-cache" | "browser";

/** One path the scan found, before Drive is checked for the copies. */
export type CleanupScanRecord = {
  kind: CleanupKind;
  /** Volume-relative path (relative to MASTRA_ROOT). */
  path: string;
  bytes: number;
};

/** One row of the dialog: one kind of removable thing in one chat. */
export type StorageCleanupItem = {
  /** Stable row key: `<kind>:<chat folder>`. */
  id: string;
  kind: CleanupKind;
  bytes: number;
  /** Every volume-relative path the row removes. */
  paths: string[];
  agentSlug: string;
  /** Null when the viewer can't run that agent (someone's private agent). */
  agentName: string | null;
  /** Whether the chat folder is the viewer's own. */
  mine: boolean;
  /** The chat's title, only for the viewer's own chats. */
  chatTitle: string | null;
  /** The copied files' names, only for the viewer's own chats. */
  fileNames: string[];
};

export type StorageInspectResult = {
  ok: true;
  totalBytes: number;
  /** Background-run event logs older than the active-write window (safe to bulk delete). */
  events: { totalBytes: number; totalCount: number; staleBytes: number; staleCount: number } | null;
  /** Observability traces DB (opt-in reset, requires a runtime restart). */
  observability: { bytes: number } | null;
  /** What can be removed because it can be fetched again. */
  items: StorageCleanupItem[];
};

/** What the scan script prints, before the route checks Drive and adds labels. */
export type StorageScan = {
  totalBytes: number;
  events: StorageInspectResult["events"];
  observability: StorageInspectResult["observability"];
  records: CleanupScanRecord[];
};

/** `agents/<agent>/users/<person>/workspace/<chat>` and what lies under it. */
export type ChatFolderPath = {
  agentSlug: string;
  userSegment: string;
  chatSegment: string;
  /** `agents/<agent>/users/<person>/workspace/<chat>` */
  chatFolder: string;
  /** Segments below the chat folder (never empty). */
  rest: string[];
};

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
/** Playwright's browser folders: `<browser>-<build>`. */
const BROWSER_DIR = /^(chromium|chromium_headless_shell|chromium-tip-of-tree|chromium-headless-shell|firefox|webkit|ffmpeg|winldd)-\d+$/;
const BROWSER_FIND_NAMES = [
  "chromium-[0-9]*",
  "chromium_headless_shell-[0-9]*",
  "chromium-tip-of-tree-[0-9]*",
  "chromium-headless-shell-[0-9]*",
  "firefox-[0-9]*",
  "webkit-[0-9]*",
  "ffmpeg-[0-9]*",
  "winldd-[0-9]*",
];

/** Split a volume-relative path at its chat folder, or null when it isn't inside one. */
export function chatFolderPath(rel: string): ChatFolderPath | null {
  if (!rel || rel.startsWith("/") || rel.includes("\0")) return null;
  const segments = rel.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
  const [agents, agentSlug, users, userSegment, workspace, chatSegment, ...rest] = segments;
  if (agents !== "agents" || users !== "users" || workspace !== "workspace") return null;
  if (!agentSlug || !userSegment || !chatSegment || rest.length === 0) return null;
  return {
    agentSlug,
    userSegment,
    chatSegment,
    chatFolder: `agents/${agentSlug}/users/${userSegment}/workspace/${chatSegment}`,
    rest,
  };
}

/**
 * What kind of removable thing a path is, by its shape alone, or null when it
 * isn't one. The cleanup route refuses every path this returns null for; the
 * agent computer then checks what is really there before removing anything.
 */
export function cleanupPathKind(
  rel: string,
): { kind: CleanupKind; chat: ChatFolderPath; driveObjectId: string | null } | null {
  const chat = chatFolderPath(rel);
  if (!chat) return null;
  const { rest } = chat;
  if (rest.length === 3 && rest[0] === "attachments" && UUID.test(rest[1])) {
    return { kind: "attachment-copies", chat, driveObjectId: rest[1].toLowerCase() };
  }
  const last = rest[rest.length - 1];
  if (last === "node_modules") return { kind: "packages", chat, driveObjectId: null };
  if (last === "_cacache") return { kind: "npm-cache", chat, driveObjectId: null };
  if (BROWSER_DIR.test(last)) return { kind: "browser", chat, driveObjectId: null };
  return null;
}

export const STORAGE_INSPECT_SCRIPT = [
  "set -uo pipefail",
  'ROOT="${MASTRA_ROOT:-/home/mastra}"',
  // Exec can attach a terminal in an ASCII locale. Encode paths before they
  // reach it so Unicode, tabs, newlines, and trailing spaces stay lossless.
  'path64() { printf "%s" "$1" | base64 | tr -d "\\n"; }',
  'if [ ! -d "$ROOT" ]; then printf "TOTAL\\t0\\n"; exit 0; fi',
  'ROOT_REAL="$(readlink -f -- "$ROOT")"',
  // du -sb (bytes) when available, else du -sk (KiB) * 1024.
  'dub() { if du -sb "$1" >/dev/null 2>&1; then du -sb "$1" | cut -f1; else du -sk "$1" 2>/dev/null | awk "{print \\$1 * 1024}"; fi; }',
  'printf "TOTAL\\t%s\\n" "$(dub "$ROOT")"',
  // background-run event logs: total + stale (not modified in the last 60 min).
  'EV="$ROOT/data/background-run-events"',
  'if [ -d "$EV" ]; then',
  '  allB=$(dub "$EV")',
  '  allC=$(find "$EV" -type f -name "*.ndjson" 2>/dev/null | wc -l)',
  // Reclaimable = the DISK space the stale logs occupy, not their logical
  // content size. These are many tiny append-only files, so a %s byte-sum reads
  // as a few bytes while each still holds a filesystem block — du reflects what
  // deleting them actually frees. Fall back to the apparent sum if du lacks
  // --files0-from.
  '  oldB=$(find "$EV" -type f -name "*.ndjson" -mmin +60 -print0 2>/dev/null | du -c --block-size=1 --files0-from=- 2>/dev/null | tail -n1 | cut -f1)',
  '  case "$oldB" in ""|*[!0-9]*) oldB=$(find "$EV" -type f -name "*.ndjson" -mmin +60 -printf "%s\\n" 2>/dev/null | awk "{s+=\\$1} END{print s+0}") ;; esac',
  '  oldC=$(find "$EV" -type f -name "*.ndjson" -mmin +60 2>/dev/null | wc -l)',
  '  printf "EVENTS\\t%s\\t%s\\t%s\\t%s\\n" "$allB" "$allC" "$oldB" "$oldC"',
  "fi",
  // observability traces DB (offered as opt-in reset, not a plain item).
  'DB="$ROOT/data/observability.duckdb"',
  '[ -f "$DB" ] && printf "DUCKDB\\t%s\\n" "$(stat -c %s "$DB" 2>/dev/null || echo 0)"',
  // Chat folders only. A folder reached through a link (anywhere on its path)
  // is skipped: its files live somewhere else.
  'for chat in "$ROOT"/agents/*/users/*/workspace/*/; do',
  '  chat="${chat%/}"',
  '  [ -d "$chat" ] || continue',
  '  rel="${chat#"$ROOT"/}"',
  '  [ "$(readlink -f -- "$chat")" = "$ROOT_REAL/$rel" ] || continue',
  `  [ -n "$(find "$chat" -mmin -${RECENT_CHAT_MINUTES} -print -quit 2>/dev/null)" ] && continue`,
  // Copies of chat attachments: plain files at attachments/<file id>/<name>.
  // The route keeps only those Drive still holds, at the same size. Small
  // copies don't add up to anything worth a row.
  '  if [ -d "$chat/attachments" ] && [ ! -L "$chat/attachments" ]; then',
  '    find "$chat/attachments" -mindepth 2 -maxdepth 2 -type f -size +256k -print0 2>/dev/null | while IFS= read -r -d "" f; do',
  '      printf "COPY64\\t%s\\t%s\\n" "$(stat -c %s "$f" 2>/dev/null || echo 0)" "$(path64 "${f#"$ROOT"/}")"',
  "    done",
  "  fi",
  // Downloads: the outermost node_modules, npm's cache, and Playwright's
  // browser folders (only finished ones, which carry its marker file).
  `  find "$chat" -type d \\( -name node_modules -o -name _cacache ${BROWSER_FIND_NAMES.map((n) => `-o -name "${n}"`).join(" ")} \\) -prune -print0 2>/dev/null | while IFS= read -r -d "" d; do`,
  '    case "${d##*/}" in',
  '      node_modules) k=packages ;;',
  '      _cacache) k=npm-cache ;;',
  '      *) [ -f "$d/INSTALLATION_COMPLETE" ] || continue; k=browser ;;',
  "    esac",
  '    printf "CACHE64\\t%s\\t%s\\t%s\\n" "$k" "$(dub "$d")" "$(path64 "${d#"$ROOT"/}")"',
  "  done",
  "done",
].join("\n");

export function parseStorageInspect(stdout: string): StorageScan {
  let totalBytes = 0;
  let events: StorageScan["events"] = null;
  let observability: StorageScan["observability"] = null;
  const byPath = new Map<string, CleanupScanRecord>();

  for (const raw of stdout.split("\n")) {
    const parts = raw.replace(/\r$/, "").split("\t");
    const tag = parts[0];
    if (tag === "TOTAL") {
      totalBytes = toBytes(parts[1]);
    } else if (tag === "EVENTS") {
      events = {
        totalBytes: toBytes(parts[1]),
        totalCount: toBytes(parts[2]),
        staleBytes: toBytes(parts[3]),
        staleCount: toBytes(parts[4]),
      };
    } else if (tag === "DUCKDB") {
      observability = { bytes: toBytes(parts[1]) };
    } else if (tag === "COPY64" || tag === "CACHE64") {
      const wanted = tag === "COPY64" ? "attachment-copies" : parts[1];
      const bytes = toBytes(tag === "COPY64" ? parts[1] : parts[2]);
      const path = decodePath(tag === "COPY64" ? parts[2] : parts[3]);
      if (!path) continue;
      // The shell's word is checked again: a record whose path isn't the kind
      // it claims is never offered.
      const shape = cleanupPathKind(path);
      if (!shape || shape.kind !== wanted) continue;
      byPath.set(path, { kind: shape.kind, path, bytes });
    }
  }

  return { totalBytes, events, observability, records: [...byPath.values()] };
}

/** What Drive says about a file a copy was made from. */
export type DriveOriginal = {
  id: string;
  filename: string | null;
  size_bytes: number | string | null;
  status: string | null;
  trashed_at: string | null;
};

/**
 * The name the runtime's attachment staging gives a copy
 * (`safeFilename` in apps/mastra-runtime/src/attachment-staging.ts).
 */
export function stagedCopyName(filename: string): string {
  const cleaned = [...filename.replace(/[\\/]+/g, "_")]
    .filter((char) => char.charCodeAt(0) > 0x1f)
    .join("")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 200) : "file";
}

/**
 * A copy may go only while its original is in Drive, ready, out of the
 * trash, under the copy's name and at the copy's size. Anything else in the
 * attachment's folder (a transcript an agent wrote next to a recording) never
 * matches, so it is never offered.
 */
export function originalStillInDrive(
  original: DriveOriginal | undefined,
  copy: { name: string; bytes: number },
): boolean {
  if (!original) return false;
  if (original.status !== "ready" || original.trashed_at) return false;
  if (original.filename == null || stagedCopyName(original.filename) !== copy.name) return false;
  const size = original.size_bytes == null ? NaN : Number(original.size_bytes);
  return Number.isFinite(size) && size === copy.bytes;
}

/**
 * Turn the scan's records into the dialog's rows: drop copies whose original
 * Drive no longer holds as it was, group what's left by chat and kind, and
 * label each row without showing anyone else's chat titles or file names.
 */
export function buildCleanupItems(
  records: CleanupScanRecord[],
  context: {
    /** Drive rows for the copies' file ids, keyed by lowercase id. */
    originals: Map<string, DriveOriginal>;
    /** Agent names by slug, only for agents the viewer can run. */
    agentNames: Map<string, string>;
    /** Titles of the viewer's own chats, by chat folder name. */
    ownChatTitles: Map<string, string>;
    /** The folder names the viewer's own files live under. */
    ownSegments: Set<string>;
  },
): StorageCleanupItem[] {
  const rows = new Map<string, StorageCleanupItem>();
  for (const record of records) {
    const shape = cleanupPathKind(record.path);
    if (!shape || shape.kind !== record.kind) continue;
    if (shape.kind === "attachment-copies") {
      const original = context.originals.get(shape.driveObjectId ?? "");
      if (!originalStillInDrive(original, { name: shape.chat.rest[2], bytes: record.bytes })) continue;
    }
    const { chat } = shape;
    const id = `${shape.kind}:${chat.chatFolder}`;
    const mine = context.ownSegments.has(chat.userSegment);
    let row = rows.get(id);
    if (!row) {
      row = {
        id,
        kind: shape.kind,
        bytes: 0,
        paths: [],
        agentSlug: chat.agentSlug,
        agentName: context.agentNames.get(chat.agentSlug) ?? null,
        mine,
        chatTitle: mine ? context.ownChatTitles.get(chat.chatSegment) ?? null : null,
        fileNames: [],
      };
      rows.set(id, row);
    }
    row.bytes += record.bytes;
    row.paths.push(record.path);
    if (mine && shape.kind === "attachment-copies") row.fileNames.push(chat.rest[2]);
  }
  return [...rows.values()]
    .filter((row) => row.bytes >= MIN_ITEM_BYTES)
    .map((row) => ({ ...row, paths: row.paths.sort(), fileNames: row.fileNames.sort() }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, MAX_ITEMS);
}

function toBytes(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Reject malformed/lossy records rather than offer a different file for deletion. */
function decodePath(encoded: string | undefined): string | null {
  if (!encoded) return null;
  const bytes = Buffer.from(encoded.trim(), "base64");
  if (bytes.toString("base64") !== encoded.trim()) return null;
  try {
    const path = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return path && !path.includes("\0") ? path : null;
  } catch {
    return null;
  }
}
