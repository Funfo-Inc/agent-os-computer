/**
 * One file of a skill: list them, read one, change one (`skill_file_read` and
 * `skill_file_edit`, tools/skills.ts).
 *
 * A skill's scripts and reference files used to arrive one way only: an owner
 * or admin uploading a zip of the whole skill. `skill_upsert` saves the
 * SKILL.md body and nothing else, so an agent told to "bundle a script" had
 * nowhere to put it, and changing one line of a script meant a person
 * rebuilding the zip and uploading it again.
 *
 * Every change here is a new version of the whole skill, published the way a
 * zip upload is (`publishEditorSkillBundle`): the other files are carried
 * over byte for byte, and the version before stays in the history to restore.
 *
 * SKILL.md is the instruction body here, without its frontmatter: the text
 * `skill_upsert` takes and `skill_history` returns. A change to it is saved by
 * `upsertEditorSkill`, so a text replace can never land in the YAML that holds
 * the skill's name and description (a broken one makes the skill fail to load
 * without a word).
 */
import type { StorageResolvedSkillType } from "@mastra/core/storage";

import type { RuntimeState } from "./agents.js";
import {
  normalizeSkillBundleEntryPath,
  SKILL_BUNDLE_ALLOWED_EXTENSIONS,
  SKILL_BUNDLE_MAX_FILES,
  SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES,
  type SkillBundleFile,
} from "./config.js";
import {
  normalizeSkillId,
  publishEditorSkillBundle,
  renderSkillMarkdown,
  rewriteSkillMarkdown,
  upsertEditorSkill,
} from "./skill-editor.js";

export const SKILL_MD = "SKILL.md";

/** A file of a skill's active version. `text` is false for a stored binary. */
export type SkillFileEntry = { path: string; bytes: number; text: boolean };

export type SkillFileAction = "created" | "edited" | "replaced" | "deleted";

/**
 * One change to one file. Exactly one of:
 * - `delete`: remove the file;
 * - `oldText` + `newText`: replace the one place `oldText` appears;
 * - `newText` alone: a new file, or with `overwrite` the whole of an existing one.
 */
export type SkillFileChange = {
  skillId: string;
  path: string;
  oldText?: string;
  newText?: string;
  overwrite?: boolean;
  delete?: boolean;
};

/** A refusal the caller can act on. `status` is the HTTP status the route answers with. */
export class SkillFileError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = "SkillFileError";
  }
}

type SkillFilesState = Pick<RuntimeState, "editor" | "storage">;

type StoredFile = { data: Uint8Array; text: boolean };

type SkillFiles = {
  resolved: StorageResolvedSkillType;
  versionNumber: number | null;
  /** The instruction body: what SKILL.md reads as here. */
  instructions: string;
  /** SKILL.md as it is published beside the other files. */
  skillMd: Uint8Array;
  /** Every other file of the active version, by path. */
  others: Map<string, StoredFile>;
};

const encode = (text: string) => new TextEncoder().encode(text);
const byteLength = (text: string) => Buffer.byteLength(text, "utf8");

async function loadSkillFiles(state: SkillFilesState, skillId: string): Promise<SkillFiles> {
  const id = normalizeSkillId(skillId);
  const resolved = id ? await state.editor.skill.getById(id).catch(() => null) : null;
  if (!resolved) {
    throw new SkillFileError(
      `no skill '${skillId}' in this agent computer's library. Skill ids are lowercase, like daily-report.`,
      404,
    );
  }
  const skillsStore = await state.storage.getStore("skills");
  const version = resolved.activeVersionId
    ? await skillsStore?.getVersion(resolved.activeVersionId).catch(() => null)
    : null;
  const instructions = (version?.instructions ?? resolved.instructions ?? "").trim();
  const entries = Object.entries((version?.tree ?? resolved.tree)?.entries ?? {});

  const others = new Map<string, StoredFile>();
  let storedSkillMd: Uint8Array | null = null;
  if (entries.length > 0) {
    const blobStore = await state.storage.getStore("blobs");
    if (!blobStore) {
      throw new Error("blobs storage domain is unavailable but a skill tree references it");
    }
    const blobs = await blobStore.getMany(Array.from(new Set(entries.map(([, entry]) => entry.blobHash))));
    for (const [path, entry] of entries) {
      const blob = blobs.get(entry.blobHash);
      // Publishing without it would drop the file from the skill for good.
      if (!blob) {
        throw new Error(`${path} of skill '${resolved.id}' is missing from storage, so nothing was changed`);
      }
      const text = entry.encoding !== "base64";
      const data = text ? encode(blob.content) : new Uint8Array(Buffer.from(blob.content, "base64"));
      if (path === SKILL_MD) storedSkillMd = data;
      else others.set(path, { data, text });
    }
  }
  // A skill saved as text only has no file tree: write the SKILL.md its other
  // files will sit beside from the stored name, description and body.
  const skillMd =
    storedSkillMd ??
    encode(
      rewriteSkillMarkdown(
        renderSkillMarkdown({
          name: resolved.name || resolved.id,
          description: resolved.description || `${resolved.id} skill`,
          license: resolved.license ?? null,
          body: "",
        }),
        { description: null, instructions },
      ),
    );
  return { resolved, versionNumber: version?.versionNumber ?? null, instructions, skillMd, others };
}

/** The skill's files, SKILL.md first. Null when there is no such skill. */
export async function listEditorSkillFiles(
  state: SkillFilesState,
  skillId: string,
): Promise<{ id: string; versionNumber: number | null; files: SkillFileEntry[] } | null> {
  const loaded = await loadSkillFiles(state, skillId).catch((error) => {
    if (error instanceof SkillFileError && error.status === 404) return null;
    throw error;
  });
  if (!loaded) return null;
  const files: SkillFileEntry[] = [
    { path: SKILL_MD, bytes: byteLength(loaded.instructions), text: true },
    ...Array.from(loaded.others, ([path, file]) => ({ path, bytes: file.data.byteLength, text: file.text })).sort(
      (a, b) => a.path.localeCompare(b.path),
    ),
  ];
  return { id: loaded.resolved.id, versionNumber: loaded.versionNumber, files };
}

/** One file's text. SKILL.md reads as the instruction body. */
export async function readEditorSkillFile(
  state: SkillFilesState,
  skillId: string,
  rawPath: string,
): Promise<{ path: string; content: string; bytes: number; versionNumber: number | null }> {
  const loaded = await loadSkillFiles(state, skillId);
  const path = skillFilePath(rawPath);
  if (path === SKILL_MD) {
    return {
      path,
      content: loaded.instructions,
      bytes: byteLength(loaded.instructions),
      versionNumber: loaded.versionNumber,
    };
  }
  const file = requireFile(loaded, path);
  return {
    path,
    content: textOf(file, path),
    bytes: file.data.byteLength,
    versionNumber: loaded.versionNumber,
  };
}

/**
 * Apply one change and publish the result as the skill's new active version.
 * Refuses anything that would change nothing, so a version in the history
 * always means a real difference.
 */
export async function editEditorSkillFile(
  state: RuntimeState,
  change: SkillFileChange,
): Promise<{ resolved: StorageResolvedSkillType; path: string; action: SkillFileAction; bytes: number }> {
  const loaded = await loadSkillFiles(state, change.skillId);
  const path = skillFilePath(change.path);
  const id = loaded.resolved.id;
  const oldText = change.oldText ?? "";
  const newText = change.newText ?? "";

  if (path === SKILL_MD) {
    if (change.delete) {
      throw new SkillFileError(`${SKILL_MD} is the skill itself and can't be deleted.`);
    }
    if (oldText.length === 0) {
      throw new SkillFileError(
        `to change ${SKILL_MD}, pass old_text (the exact part to change) and new_text. To rewrite the whole body, or change the description, use skill_upsert.`,
      );
    }
    const body = replaceOnce(loaded.instructions, oldText, newText, path).trim();
    if (!body) throw new SkillFileError(`that would leave ${SKILL_MD} empty.`);
    const resolved = await upsertEditorSkill(state, { skillId: id, instructions: body });
    return { resolved, path, action: "edited", bytes: byteLength(body) };
  }

  const existing = loaded.others.get(path);
  const others = new Map(loaded.others);
  let action: SkillFileAction;
  let bytes = 0;
  if (change.delete) {
    requireFile(loaded, path);
    others.delete(path);
    action = "deleted";
  } else if (oldText.length > 0) {
    const next = replaceOnce(textOf(requireFile(loaded, path), path), oldText, newText, path);
    others.set(path, { data: encode(next), text: true });
    action = "edited";
    bytes = byteLength(next);
  } else if (existing) {
    if (!change.overwrite) {
      throw new SkillFileError(
        `${path} already exists. To change part of it, pass old_text (the exact part to change) with new_text. To replace the whole file, pass overwrite: true.`,
      );
    }
    if (newText.length === 0) {
      throw new SkillFileError(`new_text is empty. To remove ${path}, pass delete: true.`);
    }
    if (existing.text && textOf(existing, path) === newText) {
      throw new SkillFileError(`${path} already holds exactly that text, so nothing was changed.`);
    }
    others.set(path, { data: encode(newText), text: true });
    action = "replaced";
    bytes = byteLength(newText);
  } else {
    if (newText.length === 0) {
      throw new SkillFileError(`${path} is not in this skill yet. To create it, pass its whole content as new_text.`);
    }
    requireNewFilePath(path, others);
    others.set(path, { data: encode(newText), text: true });
    action = "created";
    bytes = byteLength(newText);
  }

  const files: SkillBundleFile[] = [
    { path: SKILL_MD, data: loaded.skillMd },
    ...Array.from(others, ([filePath, file]) => ({ path: filePath, data: file.data })),
  ];
  // Only a change that adds bytes is held to the cap: a skill already over it
  // (a plugin's) can still be trimmed or corrected.
  const total = files.reduce((sum, file) => sum + file.data.byteLength, 0);
  const grew = bytes > (existing?.data.byteLength ?? 0);
  if (grew && total > SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES) {
    throw new SkillFileError(
      `that would make the skill ${total} bytes, over the ${SKILL_BUNDLE_MAX_UNCOMPRESSED_BYTES}-byte limit for one skill.`,
    );
  }
  const resolved = await publishEditorSkillBundle(state, { skillId: id, files });
  return { resolved, path, action, bytes };
}

function skillFilePath(raw: string): string {
  const path = typeof raw === "string" ? normalizeSkillBundleEntryPath(raw.trim()) : null;
  if (!path) {
    throw new SkillFileError(
      `'${raw}' is not a usable path. Give a path inside the skill, like scripts/check.py or references/fields.md.`,
    );
  }
  return path;
}

function requireFile(loaded: SkillFiles, path: string): StoredFile {
  const file = loaded.others.get(path);
  if (file) return file;
  const names = [SKILL_MD, ...Array.from(loaded.others.keys()).sort()];
  throw new SkillFileError(
    `${path} is not in skill '${loaded.resolved.id}'. Its files: ${names.join(", ")}.`,
    404,
  );
}

function textOf(file: StoredFile, path: string): string {
  if (!file.text) {
    throw new SkillFileError(`${path} is not a text file, so it can't be read or edited here.`);
  }
  return new TextDecoder("utf-8").decode(file.data);
}

/** A new file is held to what a zip upload accepts: text types only, 50 files. */
function requireNewFilePath(path: string, others: ReadonlyMap<string, StoredFile>): void {
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  if (!SKILL_BUNDLE_ALLOWED_EXTENSIONS.has(ext)) {
    throw new SkillFileError(
      `a skill can't hold a ${ext || "file with no extension"}. Allowed: ${Array.from(SKILL_BUNDLE_ALLOWED_EXTENSIONS).join(", ")}.`,
    );
  }
  // SKILL.md, the others, and this one.
  if (others.size + 2 > SKILL_BUNDLE_MAX_FILES) {
    throw new SkillFileError(`this skill already has ${others.size + 1} files; the limit is ${SKILL_BUNDLE_MAX_FILES}.`);
  }
  // The Mac's volume doesn't tell `Check.py` from `check.py`: one would
  // silently replace the other when the skill is laid down for an agent.
  const lower = path.toLowerCase();
  const clash = [SKILL_MD, ...others.keys()].find((name) => name.toLowerCase() === lower);
  if (clash) {
    throw new SkillFileError(`${path} differs from the existing ${clash} only by letter case. Use ${clash}.`);
  }
}

/**
 * Replace the one place `oldText` appears. Refuses when it appears nowhere or
 * more than once, so an edit never lands somewhere the caller didn't look at.
 */
export function replaceOnce(current: string, oldText: string, newText: string, path: string): string {
  let needle = oldText;
  let replacement = newText;
  let count = occurrences(current, needle);
  // A file saved with Windows line endings: text copied out of a read usually
  // comes back with plain line feeds.
  if (count === 0 && current.includes("\r\n") && !needle.includes("\r")) {
    needle = needle.replace(/\n/g, "\r\n");
    replacement = replacement.replace(/\r?\n/g, "\r\n");
    count = occurrences(current, needle);
  }
  if (count === 0) {
    throw new SkillFileError(
      `old_text was not found in ${path}. It must match the stored text exactly, spaces and line breaks included: read the file again with skill_file_read and copy the part to change.`,
    );
  }
  if (count > 1) {
    throw new SkillFileError(
      `old_text matches ${count} places in ${path}. Include more of the lines around it so it matches exactly one.`,
    );
  }
  if (needle === replacement) {
    throw new SkillFileError(`old_text and new_text are the same, so nothing was changed.`);
  }
  const at = current.indexOf(needle);
  return current.slice(0, at) + replacement + current.slice(at + needle.length);
}

function occurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) count += 1;
  return count;
}
