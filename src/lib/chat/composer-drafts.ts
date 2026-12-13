/**
 * Unsent composer text, kept in the browser.
 *
 * Leaving a thread — switching to another conversation, following a link,
 * closing the tab — used to throw away whatever was half-typed in the
 * composer: the state lives in `useAgentOsComposer`, and the hosts remount per
 * conversation (`key={selected.id}` in `chat-page`), so the draft died with
 * the unmount. This mirrors it into `localStorage` under a per-surface key so
 * coming back restores it.
 *
 * Deliberately local, not server state: a draft is a scratch buffer for the
 * person typing it, not something to sync across their devices or expose to
 * anyone else in the workspace. Nothing here ever reaches the API.
 *
 * The text is kept, and so are the files that are already uploaded: each one
 * is a Drive file by then, so the draft keeps its place in the text (the
 * composer's file token) plus what the composer needs to show it as a chip
 * again (Drive id, name, type, size). The server checks every file again
 * when the message is sent, so a stored id grants nothing.
 *
 * A file that was still uploading, or had failed, when the draft was saved
 * has nothing to come back to: its bytes were only in the page. It is taken
 * out of the text and its name kept, so the composer can ask for it again.
 * Writing the bare file name into the text instead (what drafts did before
 * 2026-11-16) restored text that looked like an attachment and sent none:
 * a member's two meeting recordings never reached the agent that way.
 *
 * The pinned `/command` is not kept; re-pinning it is one click.
 *
 * Storage is best-effort throughout — private mode, a full quota, or a
 * blocked origin all mean "no draft persistence", never an error the user
 * sees.
 */

import type { ChatMessageAttachment } from "@/components/shell/types";
import { attachmentToken, composerSegments } from "@/lib/chat/composer-document";
import { parseImageMarkupRef } from "@/lib/chat/image-markup";

const PREFIX = "agent-os:composer-draft:";

/** A draft nobody came back to in a month is abandoned, not pending. */
const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Ceiling on how many drafts we keep around at once. Drafts are only ever
 * dropped by the writer (there is no sweep on load), so without a cap a user
 * who types into many threads and sends from none would grow the origin's
 * storage forever. The oldest go first.
 */
const MAX_STORED_DRAFTS = 60;

/** The `Storage` surface this module needs — `localStorage` in the browser. */
export type DraftStore = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

/** What a draft surface is: one thread, or one agent's new-chat composer. */
export type ComposerDraftScope = "thread" | "agent";

/** An uploaded file the draft refers to, under the composer id in its token. */
export type ComposerDraftFile = ChatMessageAttachment & { composerId: string };

/** What a draft holds: what the composer puts back when it opens again. */
export type ComposerDraft = {
  /** The composer's text, with a file token for each of `files`. */
  text: string;
  files: ComposerDraftFile[];
  /** Files the draft named that can't come back: attach them again. */
  dropped: string[];
};

/**
 * v2 (2026-11-16) adds `files` and `dropped`. v1 held the text alone, with
 * every file written as `📎 name`; it is still read, see `fromV1Text`.
 */
type StoredDraft = {
  v: 2;
  text: string;
  files: ComposerDraftFile[];
  dropped: string[];
  savedAt: number;
};

/** A file as the composer holds it: enough to tell what a draft can keep. */
export type ComposerScratchFile = {
  id: string;
  filename: string;
  status: "uploading" | "ready" | "failed";
  attachment?: ChatMessageAttachment;
  /** A paste turned into a file: the draft keeps the pasted text itself. */
  pastedText?: string;
};

/**
 * The draft to save for the composer's current text and files: uploaded
 * files stay as tokens, pastes go back to their text, and anything else is
 * taken out and named in `dropped`.
 */
export function composerScratchDraft(
  value: string,
  items: readonly ComposerScratchFile[],
): ComposerDraft {
  const byId = new Map(items.map((item) => [item.id, item]));
  const files = new Map<string, ComposerDraftFile>();
  const dropped = new Set<string>();
  const text = composerSegments(value)
    .map((part) => {
      if (part.kind === "text") return part.text;
      const item = byId.get(part.id);
      if (item?.pastedText !== undefined) return item.pastedText;
      if (item?.status === "ready" && item.attachment) {
        files.set(item.id, storedFile(item.id, item.attachment));
        return attachmentToken({ id: item.id, filename: item.attachment.filename });
      }
      dropped.add(item?.filename ?? part.filename);
      return "";
    })
    .join("");
  return { text, files: [...files.values()], dropped: [...dropped] };
}

/**
 * Only what the chip and the send need. Not `downloadUrl`: a signed link
 * that expires, and the composer shows a stored file through its preview
 * route anyway.
 */
function storedFile(composerId: string, attachment: ChatMessageAttachment): ComposerDraftFile {
  return {
    composerId,
    driveObjectId: attachment.driveObjectId,
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    ...(typeof attachment.sizeBytes === "number" ? { sizeBytes: attachment.sizeBytes } : {}),
    ...(attachment.markup ? { markup: attachment.markup } : {}),
  };
}

/** The composer's token ids, as `composer-document` matches them. */
const COMPOSER_ID_RE = /^[\w:-]+$/;

function parseFile(value: unknown): ComposerDraftFile | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.composerId !== "string" || !COMPOSER_ID_RE.test(item.composerId)) return null;
  if (typeof item.driveObjectId !== "string" || item.driveObjectId.length === 0) return null;
  if (typeof item.filename !== "string" || typeof item.mimeType !== "string") return null;
  const markup = item.markup === undefined ? null : parseImageMarkupRef(item.markup);
  return {
    composerId: item.composerId,
    driveObjectId: item.driveObjectId,
    filename: item.filename,
    mimeType: item.mimeType,
    ...(typeof item.sizeBytes === "number" ? { sizeBytes: item.sizeBytes } : {}),
    ...(markup ? { markup } : {}),
  };
}

/**
 * Keep only the tokens whose file came back with them. A token with no file
 * (a hand-edited or half-written entry) would show a chip that blocks every
 * send, so it is dropped like an unfinished upload.
 */
function checkedDraft(text: string, files: ComposerDraftFile[], dropped: string[]): ComposerDraft {
  const byId = new Map(files.map((file) => [file.composerId, file]));
  const used = new Map<string, ComposerDraftFile>();
  const lost = new Set(dropped);
  const checked = composerSegments(text)
    .map((part) => {
      if (part.kind === "text") return part.text;
      const file = byId.get(part.id);
      if (!file) {
        lost.add(part.filename);
        return "";
      }
      used.set(file.composerId, file);
      return attachmentToken({ id: file.composerId, filename: file.filename });
    })
    .join("");
  return { text: checked, files: [...used.values()], dropped: [...lost] };
}

/**
 * A v1 draft wrote each file as `📎 name`. Those names are taken out and
 * asked for again rather than put back as text that looks like an
 * attachment. Only a name ending in an extension is recognised (`📎 report.pdf`),
 * which is what the composer wrote; anything else stays as typed.
 */
const V1_FILE_NAME_RE = /📎 ([^\n]*?\.[A-Za-z0-9]{1,10})(?=\s|$)/g;

function fromV1Text(text: string): ComposerDraft {
  const dropped = new Set<string>();
  const stripped = text.replace(V1_FILE_NAME_RE, (_match, name: string) => {
    dropped.add(name);
    return "";
  });
  return { text: stripped, files: [], dropped: [...dropped] };
}

/**
 * The storage key for one composer. Null when the workspace or the surface id
 * isn't known yet (a hub before its agent slug resolves) — callers treat that
 * as "persistence off" rather than writing to a half-built key.
 */
export function composerDraftKey(
  workspaceSlug: string | null | undefined,
  scope: ComposerDraftScope,
  id: string | null | undefined,
): string | null {
  if (!workspaceSlug || !id) return null;
  return `${PREFIX}${workspaceSlug}:${scope}:${id}`;
}

function parseDraft(raw: string | null): (ComposerDraft & { savedAt: number }) | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const item = parsed as Record<string, unknown>;
    if (typeof item.text !== "string" || typeof item.savedAt !== "number") return null;
    if (item.v === 1) return { ...fromV1Text(item.text), savedAt: item.savedAt };
    if (item.v !== 2) return null;
    const files = Array.isArray(item.files)
      ? item.files.map(parseFile).filter((file): file is ComposerDraftFile => file !== null)
      : [];
    const dropped = Array.isArray(item.dropped)
      ? item.dropped.filter((name): name is string => typeof name === "string" && name.length > 0)
      : [];
    return { ...checkedDraft(item.text, files, dropped), savedAt: item.savedAt };
  } catch {
    return null;
  }
}

/** Nothing worth restoring: no words, no files, nothing to ask for again. */
function isEmptyDraft(draft: ComposerDraft): boolean {
  return draft.text.trim().length === 0 && draft.files.length === 0 && draft.dropped.length === 0;
}

/** Every draft key currently in the store, oldest write first. */
function draftEntries(store: DraftStore): { key: string; savedAt: number }[] {
  const entries: { key: string; savedAt: number }[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (!key || !key.startsWith(PREFIX)) continue;
    // An unparseable entry sorts as ancient so the prune below evicts it.
    entries.push({ key, savedAt: parseDraft(store.getItem(key))?.savedAt ?? 0 });
  }
  return entries.sort((a, b) => a.savedAt - b.savedAt);
}

/**
 * Drop expired drafts, then the oldest survivors until the store is back
 * under the cap. Run when a NEW draft key appears (and again if a write hits
 * the quota) rather than on every keystroke — enumerating storage is O(n).
 */
export function pruneComposerDrafts(
  store: DraftStore,
  now: number = Date.now(),
): void {
  const entries = draftEntries(store);
  const kept: { key: string; savedAt: number }[] = [];
  for (const entry of entries) {
    if (now - entry.savedAt > DRAFT_TTL_MS) {
      store.removeItem(entry.key);
      continue;
    }
    kept.push(entry);
  }
  const excess = kept.length - MAX_STORED_DRAFTS;
  for (let i = 0; i < excess; i += 1) store.removeItem(kept[i].key);
}

/** The saved draft, or null when there is none (or it expired). */
export function readComposerDraftFrom(
  store: DraftStore,
  key: string,
  now: number = Date.now(),
): ComposerDraft | null {
  const stored = parseDraft(store.getItem(key));
  if (!stored) return null;
  if (now - stored.savedAt > DRAFT_TTL_MS) {
    store.removeItem(key);
    return null;
  }
  const draft = { text: stored.text, files: stored.files, dropped: stored.dropped };
  return isEmptyDraft(draft) ? null : draft;
}

/**
 * Mirror the composer's current draft. An empty one (the state right after a
 * send) REMOVES the entry — a sent message must never come back as a draft.
 * A draft whose only content is files to attach again is kept, so the
 * composer can still say which.
 */
export function writeComposerDraftTo(
  store: DraftStore,
  key: string,
  draft: ComposerDraft,
  now: number = Date.now(),
): void {
  if (isEmptyDraft(draft)) {
    store.removeItem(key);
    return;
  }
  const isNewKey = store.getItem(key) === null;
  const payload = JSON.stringify({
    v: 2,
    text: draft.text,
    files: draft.files,
    dropped: draft.dropped,
    savedAt: now,
  } satisfies StoredDraft);
  try {
    store.setItem(key, payload);
  } catch {
    // Out of quota (ours or another feature's). Make room once and retry;
    // if it still won't fit, this draft simply isn't persisted.
    pruneComposerDrafts(store, now);
    try {
      store.setItem(key, payload);
    } catch {
      return;
    }
  }
  if (isNewKey) pruneComposerDrafts(store, now);
}

/** `localStorage`, or null wherever it isn't reachable (SSR, private mode). */
function browserDraftStore(): DraftStore | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readComposerDraft(key: string | null): ComposerDraft | null {
  const store = browserDraftStore();
  if (!store || !key) return null;
  try {
    return readComposerDraftFrom(store, key);
  } catch {
    return null;
  }
}

export function writeComposerDraft(key: string | null, draft: ComposerDraft): void {
  const store = browserDraftStore();
  if (!store || !key) return;
  try {
    writeComposerDraftTo(store, key, draft);
  } catch {
    // Storage went away mid-session; nothing to do but keep typing.
  }
}
