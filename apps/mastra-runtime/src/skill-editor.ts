/**
 * Skill management through Mastra's editor.skill namespace.
 *
 * This module is the single entry point for every skill mutation in the
 * runtime. Going through `state.editor.skill` (instead of writing SKILL.md
 * directly) gives us:
 *
 *   - Real versioning: every upsert creates a new row in `skill_versions`
 *     and bumps `skills.activeVersionId`. Rollback is a one-line activeVersionId
 *     update — no overwriting the live file with an old copy.
 *   - Content-addressable blob storage: bundle uploads land in the blobs
 *     domain via `editor.skill.publish`, deduped by SHA-256.
 *   - One source of truth: `editor.skill.listResolved()` and
 *     `state.storage.getStore('skills').{listVersions, getVersion}` are
 *     enough to answer every read query. The filesystem becomes a
 *     write-through cache that materializes only the *currently active*
 *     version into per-agent skill dirs for `Workspace.skills` discovery.
 *
 * Why we still materialize to disk:
 *
 * The runtime uses code-defined `Workspace({ skills: [paths] })` rather
 * than `editor.workspace.*`, so Mastra's `applyStoredOverrides` never gets
 * to inject a versioned `SkillSource` for us. The `SkillsProcessor` reads
 * skills via `workspace.skills.list()` which walks the configured paths
 * on disk. We mirror each attached agent's active skill versions into
 * `agents/<slug>/skills/<skillId>/SKILL.md` so the existing
 * filesystem-discovery path keeps working — but the materialization is
 * now derived state, not the source of truth.
 *
 * Why we drop the tenant skills path from the workspace:
 *
 * `Workspace.skills` discovery has no notion of "attached" — every
 * SKILL.md it finds shows up in the system message. The old layout
 * included `tenantSharedSkillsPath` in the discovery paths, which meant
 * every agent saw every tenant skill in its prompt regardless of
 * `skill_names`. After this refactor the workspace only points at the
 * per-agent dir, and "attached" becomes a real filter.
 */
import type {
  StorageResolvedSkillType,
  StorageSkillSnapshotType,
  StorageCreateSkillInput,
  StorageUpdateSkillInput,
} from "@mastra/core/storage";
import { LocalSkillSource } from "@mastra/core/workspace";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, resolve, sep } from "node:path";

import {
  AgentConfigLinkError,
  agentOwnFolder,
  ensurePlainFolderSync,
  listAgentFolderSync,
  removeAgentConfigPath,
  writeAgentFileSync,
} from "./agent-config-file.js";
import {
  AGENT_SKILLS_PREFIX,
  isAgentManagerSlug,
  SkillBundleFile,
  sharedSkillsPath,
} from "./config.js";
import type { RuntimeState } from "./agents.js";
import { agentWorkspaces } from "./workspace.js";
import { expandBundles } from "./bundles.js";
import { canonicalToolIds } from "./tool-id-aliases.js";

const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

export type SkillVersionSummary = {
  versionId: string;
  versionNumber: number;
  createdAt: string | null;
  changeMessage: string | null;
  changedFields: string[];
  isActive: boolean;
};

export type SkillVersionFull = SkillVersionSummary & {
  name: string;
  description: string;
  instructions: string;
  license: string | null;
};

export type SkillSummary = {
  id: string;
  name: string;
  description: string;
  /** Full SKILL.md instructions body. Aliased to `content` on the wire
   *  for backward compatibility with the existing UI; new consumers
   *  should prefer `instructions`. */
  instructions: string;
  content: string;
  /** Workspace-relative virtual path for UI display only. The runtime
   *  reads skills via `editor.skill.*`; this just keeps the legacy
   *  `path` / `skillFile` shape that the UI / tools already expect. */
  path: string;
  skillFile: string;
  /** ISO timestamp of the active version's createdAt. */
  modifiedAt: string | null;
  /** Size in bytes of the SKILL.md body (instructions string). */
  size: number | null;
  activeVersionId: string | null;
  activeVersionNumber: number | null;
  versionCount: number;
  /** Bundle-relative file paths (e.g. `references/foo.md`, `recipes/bar.md`),
   *  sorted. Read from the active version's content tree so the UI can show a
   *  skill's folder structure without materializing it. `["SKILL.md"]` for a
   *  single-file skill; empty when the tree is unavailable. */
  files: string[];
};

/**
 * Normalize a `skill_names` entry to the bare skill id used as the
 * key in `editor.skill`. Accepts the bare id (`xlsx`) or legacy
 * `skills/<id>` / `skills/<id>/SKILL.md` refs that earlier UI
 * versions stored in agent snapshots, and returns "" for anything
 * that doesn't survive the id-shape check.
 */
export function normalizeSkillId(value: string): string {
  const stripped = value
    .trim()
    .toLowerCase()
    .replace(/^shared\/skills\//, "")
    .replace(/^skills\//, "")
    .replace(/\/skill\.md$/i, "");
  return SKILL_ID_PATTERN.test(stripped) ? stripped : "";
}

/** Mastra's spec says skill `name` is lowercase letters/numbers/hyphens
 *  only. Our skillIds also allow underscores for backward-compat with
 *  existing tenants — strip them when feeding `name` to the storage
 *  layer so the metadata block is spec-compliant. */
function metadataName(skillId: string): string {
  return skillId.replace(/_/g, "-").slice(0, 64);
}

/**
 * Create or update a skill via editor.skill. When the skill already
 * exists, this creates a new version AND moves activeVersionId to it —
 * `editor.skill.update()` only writes the version row, leaving the
 * active pointer where it was, so callers would keep resolving the old
 * content forever (that stranded every tenant's `agent-profile` on the
 * pre-redesign version even after boot republished the new one).
 *
 * An omitted `description` keeps the stored one (`skill_upsert` makes it
 * optional; the `<id> skill` placeholder is only for brand-new skills).
 * A multi-file skill is republished as a bundle — see
 * `republishBundleWithBody`.
 */
export async function upsertEditorSkill(
  state: RuntimeState,
  input: {
    skillId: string;
    description?: string;
    instructions: string;
    license?: string;
  },
): Promise<StorageResolvedSkillType> {
  const id = normalizeSkillId(input.skillId);
  if (!id) {
    throw new Error(
      `invalid skill id: "${input.skillId}". Use lowercase letters, numbers, underscores, or hyphens.`,
    );
  }
  const instructions = input.instructions.trim();
  if (!instructions) {
    throw new Error("instructions are required");
  }
  const existing = await state.editor.skill.getById(id).catch(() => null);
  const newDescription = input.description?.trim() || null;
  const description = newDescription || existing?.description?.trim() || `${id} skill`;

  const snapshot: StorageSkillSnapshotType = {
    name: metadataName(id),
    description,
    instructions,
    ...(input.license ? { license: input.license } : {}),
  };

  if (!existing) {
    const createInput: StorageCreateSkillInput = { id, ...snapshot };
    const created = await state.editor.skill.create(createInput);
    // `editor.skill.create()` writes the thin record and the v1 row, but
    // doesn't auto-link `activeVersionId`. Without this heal step the
    // skill resolves with no active version and the UI shows "v?" until
    // someone manually restores. Fix it here so the first version is
    // always the active one.
    return ensureActiveVersionLink(state, created);
  }
  const bundled = await republishBundleWithBody(state, existing, {
    description: newDescription,
    instructions,
  });
  if (bundled) return bundled;
  const updateInput: StorageUpdateSkillInput = { id, ...snapshot };
  const updated = await state.editor.skill.update(updateInput);
  return activateNewestVersion(state, updated);
}

/**
 * The file tree of the skill's active version, or null for a single-file
 * skill. This tree — not the version's `instructions` — is what
 * `writeSkillToAgentDir` lays down, so it decides what the agent reads.
 */
async function activeSkillTree(
  state: Pick<RuntimeState, "storage">,
  resolved: StorageResolvedSkillType,
): Promise<NonNullable<StorageResolvedSkillType["tree"]> | null> {
  const skillsStore = await state.storage.getStore("skills");
  const version = resolved.activeVersionId
    ? await skillsStore?.getVersion(resolved.activeVersionId).catch(() => null)
    : null;
  const tree = version?.tree ?? resolved.tree;
  return tree && Object.keys(tree.entries).length > 0 ? tree : null;
}

/**
 * Text upsert onto a multi-file skill (a bundle upload or CLI skill pack).
 * `editor.skill.update({ instructions })` writes a version whose
 * `instructions` are new but whose file tree is copied forward — old
 * SKILL.md blob included — so every attached agent kept reading the OLD
 * body while the library showed the new one. Instead, republish the bundle:
 * the same files, with SKILL.md rewritten to the new body (and description,
 * when one was given; its other frontmatter keys are kept).
 *
 * Returns null for a single-file skill, which the plain update handles.
 */
async function republishBundleWithBody(
  state: RuntimeState,
  existing: StorageResolvedSkillType,
  input: { description: string | null; instructions: string },
): Promise<StorageResolvedSkillType | null> {
  const tree = await activeSkillTree(state, existing);
  if (!tree) return null;
  const blobStore = await state.storage.getStore("blobs");
  if (!blobStore) {
    throw new Error("blobs storage domain is unavailable but a skill tree references it");
  }
  const blobs = await blobStore.getMany(
    Array.from(new Set(Object.values(tree.entries).map((entry) => entry.blobHash))),
  );
  const files: SkillBundleFile[] = [];
  let currentSkillMd: string | null = null;
  for (const [path, entry] of Object.entries(tree.entries)) {
    const blob = blobs.get(entry.blobHash);
    if (!blob) continue;
    if (path === "SKILL.md") {
      currentSkillMd = blob.content;
      continue;
    }
    files.push({
      path,
      data:
        entry.encoding === "base64"
          ? new Uint8Array(Buffer.from(blob.content, "base64"))
          : new TextEncoder().encode(blob.content),
    });
  }
  // No SKILL.md blob, or one without frontmatter: start from the stored
  // name/description so the republished bundle still parses to them.
  const base =
    currentSkillMd && /^---\r?\n/.test(currentSkillMd)
      ? currentSkillMd
      : renderSkillMarkdown({
          name: existing.name || existing.id,
          description: existing.description || `${existing.id} skill`,
          license: existing.license ?? null,
          body: "",
        });
  const skillMd = rewriteSkillMarkdown(base, input);
  files.push({ path: "SKILL.md", data: new TextEncoder().encode(skillMd) });
  return publishEditorSkillBundle(state, { skillId: existing.id, files });
}

/**
 * Replace a SKILL.md's body, keeping its frontmatter. A non-null
 * `description` replaces the `description:` entry (including an indented
 * block-scalar continuation) or is appended when there is none.
 */
export function rewriteSkillMarkdown(
  raw: string,
  input: { description: string | null; instructions: string },
): string {
  const text = raw.replace(/\r\n?/g, "\n");
  const frontmatter = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
  let lines = frontmatter !== undefined ? frontmatter.split("\n") : [];
  if (input.description !== null) {
    const quoted = `description: ${JSON.stringify(input.description)}`;
    const start = lines.findIndex((line) => /^description\s*:/.test(line));
    if (start === -1) {
      lines = [...lines, quoted];
    } else {
      // Skip the old value's continuation lines (a `>`/`|` block scalar).
      let end = start + 1;
      while (end < lines.length && /^(\s+\S.*|\s*)$/.test(lines[end] ?? "")) end += 1;
      lines = [...lines.slice(0, start), quoted, ...lines.slice(end)];
    }
  }
  return ["---", ...lines, "---", "", input.instructions.trim(), ""].join("\n");
}

/**
 * If a skill record has no `activeVersionId` but at least one version row
 * exists, point `activeVersionId` at the newest version. No-op when the
 * pointer is already set or no versions exist.
 */
async function ensureActiveVersionLink(
  state: RuntimeState,
  resolved: StorageResolvedSkillType,
): Promise<StorageResolvedSkillType> {
  if (resolved.activeVersionId) return resolved;
  return activateNewestVersion(state, resolved);
}

/**
 * Point `activeVersionId` at the skill's newest version row. No-op when the
 * pointer is already there or no versions exist.
 */
async function activateNewestVersion(
  state: RuntimeState,
  resolved: StorageResolvedSkillType,
): Promise<StorageResolvedSkillType> {
  const skillsStore = await state.storage.getStore("skills");
  if (!skillsStore) return resolved;
  const { versions } = await skillsStore.listVersions({
    skillId: resolved.id,
    perPage: 1,
    orderBy: { field: "versionNumber", direction: "DESC" },
  });
  const newest = versions[0];
  if (!newest || resolved.activeVersionId === newest.id) return resolved;
  return state.editor.skill.update({ id: resolved.id, activeVersionId: newest.id });
}

/**
 * Publish a multi-file skill bundle from a temp directory through
 * `editor.skill.publish`. This stores every file in the bundle into
 * the blob store (deduped by SHA-256) and creates a new version row
 * with the resulting `SkillVersionTree` manifest.
 *
 * The temp dir is laid out as `<bundleDir>/<skillId>/SKILL.md` so the
 * skillPath argument is `skillId`.
 *
 * If `editor.skill` has no thin record for this id yet, we seed one
 * via `create()` first using the SKILL.md body so the subsequent
 * publish (which the storage layer treats as an *update* with snapshot
 * fields → new version) has an existing row to bump.
 */
export async function publishEditorSkillBundle(
  state: RuntimeState,
  input: { skillId: string; files: SkillBundleFile[] },
): Promise<StorageResolvedSkillType> {
  const id = normalizeSkillId(input.skillId);
  if (!id) throw new Error(`invalid skill id: "${input.skillId}"`);
  const skillMd = input.files.find((file) => file.path === "SKILL.md");
  if (!skillMd) throw new Error("bundle missing SKILL.md at root");

  const existing = await state.editor.skill.getById(id).catch(() => null);
  if (!existing) {
    const raw = new TextDecoder("utf-8", { fatal: false }).decode(skillMd.data);
    const description = parseBundleDescription(raw) ?? `${id} skill`;
    const instructions = stripFrontmatter(raw).trim() || `# ${id}\n`;
    await state.editor.skill.create({
      id,
      name: id.replace(/_/g, "-").slice(0, 64),
      description,
      instructions,
    });
  }

  const tempRoot = await mkdtempPlain("agent-os-skill-publish-");
  const skillDir = resolve(tempRoot, id);
  try {
    await mkdir(skillDir, { recursive: true });
    for (const file of input.files) {
      const target = resolve(skillDir, file.path);
      if (target !== skillDir && !target.startsWith(`${skillDir}${sep}`)) {
        throw new Error(`bundle entry escapes skill dir: ${file.path}`);
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.data);
    }
    const source = new LocalSkillSource({ basePath: tempRoot });
    return await state.editor.skill.publish(id, source, id);
  } finally {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

function parseBundleDescription(raw: string): string | null {
  const match = raw.match(/^---\n([\s\S]*?)\n---/);
  const block = match?.[1];
  if (!block) return null;
  const line = block.split("\n").find((value) => /^description:\s*/.test(value));
  if (!line) return null;
  return (
    unquoteFrontmatterScalar(line.replace(/^description:\s*/, "").trim()) || null
  );
}

/**
 * Undo YAML scalar quoting on a single-line frontmatter value. A double-quoted
 * YAML scalar uses the same escapes as JSON, so JSON.parse recovers the real
 * text; single-quoted and plain scalars keep the legacy outer-quote strip.
 * Counterpart of `renderSkillMarkdown`'s JSON.stringify quoting — the naive
 * strip left literal \" sequences in stored descriptions, which re-emitted as
 * invalid YAML and made the skill silently fail to load.
 */
export function unquoteFrontmatterScalar(value: string): string {
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      // Malformed escapes — fall through to the legacy strip.
    }
  }
  return value.replace(/^["']|["']$/g, "").trim();
}

async function mkdtempPlain(prefix: string): Promise<string> {
  const { mkdtemp } = await import("node:fs/promises");
  return mkdtemp(resolve(tmpdir(), prefix));
}

/**
 * Roll back the active version pointer to a previous version, without
 * creating a new version row. Mastra's `editor.skill.update` separates
 * thin-record fields (`activeVersionId`) from snapshot fields, so an
 * update that carries only `activeVersionId` is a pointer flip, not a
 * new version.
 */
export async function restoreEditorSkillVersion(
  state: RuntimeState,
  skillId: string,
  versionId: string,
): Promise<StorageResolvedSkillType> {
  const id = normalizeSkillId(skillId);
  if (!id) throw new Error(`invalid skill id: "${skillId}"`);
  const skillsStore = await state.storage.getStore("skills");
  if (!skillsStore) throw new Error("skills storage domain is unavailable");
  const version = await skillsStore.getVersion(versionId);
  if (!version || version.skillId !== id) {
    throw new Error(`version ${versionId} was not found for skill ${id}`);
  }
  return state.editor.skill.update({ id, activeVersionId: versionId });
}

export async function deleteEditorSkill(
  state: RuntimeState,
  skillId: string,
): Promise<void> {
  const id = normalizeSkillId(skillId);
  if (!id) throw new Error(`invalid skill id: "${skillId}"`);
  await state.editor.skill.delete(id);
}

export async function getEditorSkillResolved(
  state: RuntimeState,
  skillId: string,
): Promise<StorageResolvedSkillType | null> {
  const id = normalizeSkillId(skillId);
  if (!id) return null;
  return state.editor.skill.getById(id).catch(() => null);
}

export async function listEditorSkills(
  state: RuntimeState,
): Promise<SkillSummary[]> {
  const { skills } = await state.editor.skill.listResolved({ perPage: false });
  return Promise.all(
    skills.map(async (skill) => toSummary(state, skill)),
  );
}

export async function summarizeEditorSkill(
  state: RuntimeState,
  resolved: StorageResolvedSkillType,
): Promise<SkillSummary> {
  return toSummary(state, resolved);
}

async function toSummary(
  state: RuntimeState,
  resolved: StorageResolvedSkillType,
): Promise<SkillSummary> {
  const skillsStore = await state.storage.getStore("skills");
  const activeVersion = resolved.activeVersionId
    ? await skillsStore?.getVersion(resolved.activeVersionId).catch(() => null)
    : null;
  const versions = skillsStore
    ? await skillsStore
        .listVersions({ skillId: resolved.id, perPage: false })
        .then((res) => res.versions)
        .catch(() => [])
    : [];
  const instructions = activeVersion?.instructions ?? resolved.instructions ?? "";
  // The content tree (path → blob) is the bundle's file manifest. A multi-file
  // skill (e.g. one published with references/ and recipes/) carries every
  // relative path here; a single-file skill has no tree, so fall back to just
  // SKILL.md. Surfaced as `files` so the UI can render the folder structure.
  const tree = activeVersion?.tree ?? resolved.tree;
  const files =
    tree && Object.keys(tree.entries).length > 0
      ? Object.keys(tree.entries).sort()
      : ["SKILL.md"];
  return {
    id: resolved.id,
    name: activeVersion?.name ?? resolved.name ?? resolved.id,
    description: activeVersion?.description ?? resolved.description ?? "",
    instructions,
    content: instructions,
    path: `skills/${resolved.id}`,
    skillFile: `skills/${resolved.id}/SKILL.md`,
    modifiedAt: toIsoString(activeVersion?.createdAt ?? null),
    size: instructions.length,
    activeVersionId: resolved.activeVersionId ?? null,
    activeVersionNumber: activeVersion?.versionNumber ?? null,
    versionCount: versions.length,
    files,
  };
}

/**
 * List every version of a skill, newest first. The `isActive` flag is
 * stamped against the agent's current `activeVersionId` so callers can
 * highlight the current row without a second lookup.
 */
export async function listEditorSkillVersions(
  state: RuntimeState,
  skillId: string,
): Promise<SkillVersionSummary[]> {
  const id = normalizeSkillId(skillId);
  if (!id) return [];
  const skillsStore = await state.storage.getStore("skills");
  if (!skillsStore) return [];
  const skill = await state.editor.skill.getById(id).catch(() => null);
  const activeVersionId = skill?.activeVersionId ?? null;
  const { versions } = await skillsStore.listVersions({
    skillId: id,
    perPage: false,
    orderBy: { field: "versionNumber", direction: "DESC" },
  });
  return versions.map((version) => ({
    versionId: version.id,
    versionNumber: version.versionNumber,
    createdAt: toIsoString(version.createdAt),
    changeMessage: version.changeMessage ?? null,
    changedFields: Array.isArray(version.changedFields) ? version.changedFields : [],
    isActive: activeVersionId === version.id,
  }));
}

export async function getEditorSkillVersion(
  state: RuntimeState,
  skillId: string,
  versionId: string,
): Promise<SkillVersionFull | null> {
  const id = normalizeSkillId(skillId);
  if (!id) return null;
  const skillsStore = await state.storage.getStore("skills");
  if (!skillsStore) return null;
  const version = await skillsStore.getVersion(versionId);
  if (!version || version.skillId !== id) return null;
  const skill = await state.editor.skill.getById(id).catch(() => null);
  return {
    versionId: version.id,
    versionNumber: version.versionNumber,
    createdAt: toIsoString(version.createdAt),
    changeMessage: version.changeMessage ?? null,
    changedFields: Array.isArray(version.changedFields) ? version.changedFields : [],
    isActive: skill?.activeVersionId === version.id,
    name: version.name,
    description: version.description,
    instructions: version.instructions,
    license: version.license ?? null,
  };
}

/**
 * Return the list of agent slugs that have this skill attached: the skillId
 * appears in the agent's `skills` snapshot, or a bundle the agent holds brings
 * it (bundles.ts) — a skill that arrived with a bundle is refreshed and swept
 * like one listed by name.
 */
export async function agentsAttachedToSkill(
  state: RuntimeState,
  skillId: string,
): Promise<string[]> {
  const id = normalizeSkillId(skillId);
  if (!id) return [];
  const { agents } = await state.editor.agent.listResolved({
    perPage: false,
    status: "published",
  });
  return agents
    .filter((agent) => {
      // Tolerate legacy `skills/<id>` keys still present in agent snapshots
      // that haven't been saved since the editor.skill migration. New saves
      // rewrite them to bare `<id>` via `normalizeSkillId`.
      return agentSkillNamesWithBundles(agent).some((key) => normalizeSkillId(key) === id);
    })
    .map((agent) => agent.id);
}

/** A stored snapshot field (`skills`, `tools`) as its keys; conditional records read their first variant. */
function snapshotRecordKeys(field: unknown): string[] {
  const record = Array.isArray(field)
    ? (field[0] as { value?: Record<string, unknown> } | undefined)?.value
    : (field as Record<string, unknown> | undefined);
  return record && typeof record === "object" ? Object.keys(record) : [];
}

/**
 * An agent snapshot's skill names with its bundles made whole (bundles.ts) —
 * the list to materialize and to match a skill against, so a bundle-implied
 * skill is never swept as an orphan.
 */
export function agentSkillNamesWithBundles(agent: { skills?: unknown; tools?: unknown }): string[] {
  return expandBundles({
    tools: canonicalToolIds(snapshotRecordKeys(agent.tools)),
    skills: snapshotRecordKeys(agent.skills),
  }).skills;
}

/**
 * Skills an agent gets from being a **Project member** rather than from an
 * explicit `skill_names` entry — the skill-side mirror of the auto-attached
 * member toolset (`autoProjectToolsForMemberships` in tools/projects.ts).
 *
 * The member content tools (`project_upsert`, `table_*`) arrive on membership
 * alone, so their authoring conventions have to arrive the same way; requiring
 * an operator to remember `skill_names` would mean the agents actually writing
 * Pages are the ones without the guidance.
 */
export const MEMBERSHIP_AUTO_SKILL_IDS: readonly string[] = ["project-authoring"];

/**
 * Remove a retired skill's materialized copy from every agent on the volume.
 * Retirement can't find these copies by `skill_names` alone: a membership- or
 * base-implied skill was laid down on agents that never listed it, and only an
 * agent update would otherwise revisit those dirs. Returns the swept slugs.
 */
export async function sweepSkillFromAllAgents(root: string, id: string): Promise<string[]> {
  const slugs = await readdir(resolve(root, "agents")).catch(() => [] as string[]);
  const swept: string[] = [];
  for (const slug of slugs) {
    const own = agentOwnFolder(root, slug);
    const agentSkillsDir = sharedSkillsPath(root, slug);
    const skillDir = resolve(agentSkillsDir, id);
    if (skillDir === agentSkillsDir || !skillDir.startsWith(`${agentSkillsDir}${sep}`)) continue;
    if (!(listAgentFolderSync(own, agentSkillsDir) ?? []).includes(id)) continue;
    await removeAgentConfigPath(own, skillDir);
    swept.push(slug);
  }
  return swept;
}

/** Skill folders and files are read by the agent's commands, so they stay readable to them. */
const SKILL_FOLDER_MODE = 0o755;
const SKILL_FILE_MODE = 0o644;

/**
 * The agent's skills folder, made through real folders only.
 *
 * An agent's commands can write its own folder, `skills/` included. Every
 * step below used to go by path: a link a command left at `skills/` took the
 * writes wherever it pointed, and the sweep of skills the agent no longer has
 * removed everything it found there that was not one of them (with a link to
 * the volume, the Keychain's folder and every agent's). So a link or a file
 * where the folder belongs is removed as itself, never followed, and the
 * folder made again; everything after goes through the folder itself
 * (agent-config-file.ts).
 */
async function agentSkillsFolder(root: string, slug: string): Promise<{ own: string; dir: string }> {
  const own = agentOwnFolder(root, slug);
  const dir = sharedSkillsPath(root, slug);
  try {
    ensurePlainFolderSync(own, dir, SKILL_FOLDER_MODE);
  } catch (error) {
    if (!(error instanceof AgentConfigLinkError) || error.path !== dir) throw error;
    console.warn(`[skills] ${slug}: skills/ was a link or a file; removed it, not what it pointed at`);
    await removeAgentConfigPath(own, dir);
    ensurePlainFolderSync(own, dir, SKILL_FOLDER_MODE);
  }
  return { own, dir };
}

/**
 * Skills EVERY agent carries without listing them in `skill_names` — the
 * skill-side mirror of the baseline toolset (`DEFAULT_AGENT_BASE_TOOLS` in
 * config.ts). Every agent can write an `.html` file the workspace previews, so
 * the house style for that HTML (`html-design`) has to arrive the same way:
 * per-template `skillNames` would mean a version bump on every specialist plus
 * a fleet backfill for one stylesheet, and an agent an operator creates by hand
 * would still miss it. The product map (`agent-os-platform`) is here for the
 * same reason: every agent fields "how does this work / who do I ask"
 * questions, and while it rode `skill_names` only the seeded roster had it —
 * specialists and hand-built agents answered from guesses. `goal-setting`
 * backs the `/goal` command every agent is offered: any agent may plan a goal
 * and run its sessions, handing the build to the person's Project Manager.
 *
 * Laid down on every agent build (`materializeAttachedSkillsForAgent`) and
 * pushed to all published agents when the baked skill (re)publishes at boot
 * (`skill-bootstrap.ts`), so a new image's copy reaches agents built before it
 * existed. Listing one of these in `skill_names` explicitly changes nothing.
 * If one is ever retired, its dir stops resolving and the ordinary sweep
 * reclaims it on the next build.
 */
export const BASE_AUTO_SKILL_IDS: readonly string[] = ["html-design", "agent-os-platform", "goal-setting"];

/**
 * Skills a member's Agent Manager carries by slug (`isAgentManagerSlug`), the
 * skill-side twin of `agentManagerTools` in tools.ts: `agent_eval` arrives on
 * the slug alone, so the method for using it has to arrive the same way.
 * `personal-setup` is the Agent Manager's conversation for setting a person up
 * with agents around their role (docs/owner-setup.md); a new owner lands in it
 * right after the setup wizard, and anyone starts it from the account menu.
 * Laid down and refreshed exactly like the base skills; any other agent gets
 * none of them.
 */
export const AGENT_MANAGER_AUTO_SKILL_IDS: readonly string[] = ["agent-evaluation", "personal-setup"];

/** The base skills plus, for an Agent Manager, its role skills. */
export function autoSkillIdsForAgent(slug: string): readonly string[] {
  return isAgentManagerSlug(slug) ? [...BASE_AUTO_SKILL_IDS, ...AGENT_MANAGER_AUTO_SKILL_IDS] : BASE_AUTO_SKILL_IDS;
}

/**
 * True for a skill agents carry without listing it in `skill_names` (a base,
 * Agent Manager or Project-membership skill). `agentsAttachedToSkill` reads
 * `skill_names` only, so for these an empty result doesn't mean no agent has
 * the skill — `skill_upsert` uses this to keep its "nobody carries this yet"
 * note off them.
 */
export function isAutoAttachedSkillId(skillId: string): boolean {
  const id = normalizeSkillId(skillId);
  return (
    BASE_AUTO_SKILL_IDS.includes(id) ||
    AGENT_MANAGER_AUTO_SKILL_IDS.includes(id) ||
    MEMBERSHIP_AUTO_SKILL_IDS.includes(id)
  );
}

/** Everything `materializeAttachedSkillsForAgent` needs — a structural subset
 * of `RuntimeState` so `buildAgents` (which holds the parts, not the state) can
 * call it during agent construction. */
export type SkillMaterializeContext = Pick<RuntimeState, "env" | "editor" | "storage">;

/**
 * Materialize every attached skill for an agent into its per-agent
 * skills dir so the runtime workspace's filesystem-based skill
 * discovery sees the current active version.
 *
 * This both (a) lays down fresh content from the blob store and (b)
 * sweeps stale skill directories that aren't in the attached list, so
 * detaching a skill actually removes it from the agent's runtime view.
 *
 * `skillNames` is the list of skillIds attached to the agent (i.e.
 * `Object.keys(snapshot.skills)`). Names that don't resolve to a known
 * `editor.skill` record are silently skipped — they're dangling
 * attachments that the operator should clean up.
 *
 * Membership-implied skills (`MEMBERSHIP_AUTO_SKILL_IDS`) are resolved here
 * rather than by each caller, so the sweep below never mistakes an
 * auto-attached dir for an orphan and deletes it on the next agent update.
 */
export async function materializeAttachedSkillsForAgent(
  state: SkillMaterializeContext,
  slug: string,
  skillNames: string[],
): Promise<void> {
  const { own, dir: agentSkillsDir } = await agentSkillsFolder(state.env.root, slug);

  const expected = new Set<string>();
  for (const rawName of skillNames) {
    const id = normalizeSkillId(rawName);
    if (!id) continue;
    expected.add(id);
    const resolved = await state.editor.skill.getById(id).catch(() => null);
    if (!resolved) continue;
    await writeSkillToAgentDir(state, own, agentSkillsDir, resolved);
  }

  // Membership-implied skills, added only when they actually resolve: an
  // unresolvable one stays out of `expected` so a deleted default skill's dir
  // is still swept below instead of being pinned forever.
  if (await agentHasProjectMemberships(state, slug)) {
    for (const id of MEMBERSHIP_AUTO_SKILL_IDS) {
      if (expected.has(id)) continue;
      const resolved = await state.editor.skill.getById(id).catch(() => null);
      if (!resolved) continue;
      expected.add(id);
      await writeSkillToAgentDir(state, own, agentSkillsDir, resolved);
    }
  }

  // Base skills (and an Agent Manager's role skills), same contract: only
  // while they resolve.
  for (const id of autoSkillIdsForAgent(slug)) {
    if (expected.has(id)) continue;
    const resolved = await state.editor.skill.getById(id).catch(() => null);
    if (!resolved) continue;
    expected.add(id);
    await writeSkillToAgentDir(state, own, agentSkillsDir, resolved);
  }

  // Sweep skill directories the agent no longer has attached.
  const names = listAgentFolderSync(own, agentSkillsDir) ?? [];
  for (const name of names) {
    if (expected.has(name)) continue;
    const dir = resolve(agentSkillsDir, name);
    if (dir !== agentSkillsDir && !dir.startsWith(`${agentSkillsDir}${sep}`)) continue;
    await removeAgentConfigPath(own, dir).catch(() => undefined);
  }

  // A LIVE agent re-reads its skills dir lazily — since core 1.75 the step-0
  // refresh doesn't block the turn and re-checks only after a 30 s cooldown —
  // so without this an edit published here kept serving the old SKILL.md for
  // up to a turn past that. Agent builds pass a context with no `agents`; their
  // fresh workspace discovers on first use anyway.
  const live = "agents" in state ? (state as RuntimeState).agents.get(slug) : undefined;
  if (!live) return;
  // With per-request scoping an agent has one workspace per person and
  // conversation (workspace.ts), each with its own skills index: refresh all.
  const workspaces = agentWorkspaces(slug);
  if (workspaces.length === 0) {
    const workspace = await live.getWorkspace().catch(() => undefined);
    if (workspace) workspaces.push(workspace);
  }
  await Promise.all(workspaces.map((workspace) => workspace.skills?.refresh().catch(() => undefined)));
}

/**
 * Lay the base skills (`BASE_AUTO_SKILL_IDS`) down on one agent without
 * touching anything else in its skills dir. The boot bootstrap runs this for
 * every published agent after it (re)publishes a base skill: those agents were
 * built before the skill existed (or hold its previous version), and nothing
 * in their `skill_names` would lead `rematerializeAgentsAttachedTo` to them.
 */
export async function syncBaseSkillsForAgent(
  state: SkillMaterializeContext,
  slug: string,
): Promise<void> {
  for (const id of autoSkillIdsForAgent(slug)) {
    const resolved = await state.editor.skill.getById(id).catch(() => null);
    if (!resolved) continue;
    const { own, dir } = await agentSkillsFolder(state.env.root, slug);
    await writeSkillToAgentDir(state, own, dir, resolved);
  }
}

/**
 * Lay down any of an agent's skills that has no dir yet, touching nothing
 * else: no sweep, no rewrite of a dir that is there. Run on every agent build
 * with the row's skill list, which carries its bundles' skills (bundles.ts):
 * an agent saved holding part of a bundle reads as carrying the rest, and this
 * is what puts those skills on disk without waiting for a save or a skill
 * republish to re-materialize it. Unresolvable ids are skipped, like the full
 * materialize does.
 */
export async function layDownMissingSkillsForAgent(
  state: SkillMaterializeContext,
  slug: string,
  skillNames: readonly string[],
): Promise<string[]> {
  const agentSkillsDir = sharedSkillsPath(state.env.root, slug);
  const present = new Set(listAgentFolderSync(agentOwnFolder(state.env.root, slug), agentSkillsDir) ?? []);
  const laid: string[] = [];
  for (const rawName of skillNames) {
    const id = normalizeSkillId(rawName);
    if (!id) continue;
    const skillDir = resolve(agentSkillsDir, id);
    if (skillDir === agentSkillsDir || !skillDir.startsWith(`${agentSkillsDir}${sep}`)) continue;
    if (present.has(id)) continue;
    const resolved = await state.editor.skill.getById(id).catch(() => null);
    if (!resolved) continue;
    const { own, dir } = await agentSkillsFolder(state.env.root, slug);
    await writeSkillToAgentDir(state, own, dir, resolved);
    laid.push(id);
  }
  return laid;
}

/** Fail closed to "not a member": a mirror hiccup should cost the agent a skill,
 * never block agent construction. */
async function agentHasProjectMemberships(
  state: SkillMaterializeContext,
  slug: string,
): Promise<boolean> {
  const { getProjectIndexStore } = await import("./projects/store.js");
  const memberships = await getProjectIndexStore(state.env.root)
    .agentMemberships(slug)
    .catch(() => []);
  return memberships.length > 0;
}

/**
 * Bring the membership-implied skills in line with an agent's CURRENT
 * membership — lay them down when it is a Project member, remove them once it
 * has left its last Project.
 *
 * Deliberately narrow: it only ever touches `MEMBERSHIP_AUTO_SKILL_IDS` dirs,
 * never the explicitly-attached ones, so it is safe to run on every agent build
 * (the path a membership push reloads through) without rewriting the agent's
 * whole skills dir each time.
 *
 * `attachedSkillNames` is the agent's own `skill_names`: an operator who
 * attached the same skill by name keeps it after leaving the Project, so we
 * only ever sweep a dir we would have written ourselves.
 */
export async function syncMembershipSkillsForAgent(
  state: SkillMaterializeContext,
  slug: string,
  hasMemberships: boolean,
  attachedSkillNames: string[] = [],
): Promise<void> {
  const attached = new Set(attachedSkillNames.map(normalizeSkillId).filter(Boolean));
  const own = agentOwnFolder(state.env.root, slug);
  const agentSkillsDir = sharedSkillsPath(state.env.root, slug);
  for (const id of MEMBERSHIP_AUTO_SKILL_IDS) {
    if (attached.has(id)) continue;
    const skillDir = resolve(agentSkillsDir, id);
    if (skillDir === agentSkillsDir || !skillDir.startsWith(`${agentSkillsDir}${sep}`)) continue;
    if (!hasMemberships) {
      await removeAgentConfigPath(own, skillDir).catch(() => undefined);
      continue;
    }
    const resolved = await state.editor.skill.getById(id).catch(() => null);
    if (!resolved) continue;
    const folder = await agentSkillsFolder(state.env.root, slug);
    await writeSkillToAgentDir(state, folder.own, folder.dir, resolved);
  }
}

/**
 * Lay one skill down in the agent's skills folder. `own` is the agent's own
 * folder: every write goes through real folders below it, never a link a
 * command left (agent-config-file.ts).
 */
async function writeSkillToAgentDir(
  state: SkillMaterializeContext,
  own: string,
  agentSkillsDir: string,
  resolved: StorageResolvedSkillType,
): Promise<void> {
  const skillDir = resolve(agentSkillsDir, resolved.id);
  if (skillDir !== agentSkillsDir && !skillDir.startsWith(`${agentSkillsDir}${sep}`)) {
    return;
  }
  // Purge any prior materialization so a removed reference/script file
  // doesn't linger after a skill is updated.
  await removeAgentConfigPath(own, skillDir).catch(() => undefined);
  ensurePlainFolderSync(own, skillDir, SKILL_FOLDER_MODE);
  const writeOptions = { mode: SKILL_FILE_MODE, folderMode: SKILL_FOLDER_MODE };

  // Multi-file bundle: materialize from the blob store using the version's tree.
  const skillsStore = await state.storage.getStore("skills");
  const version = resolved.activeVersionId
    ? await skillsStore?.getVersion(resolved.activeVersionId).catch(() => null)
    : null;
  const tree = version?.tree ?? resolved.tree;
  if (tree && Object.keys(tree.entries).length > 0) {
    const blobStore = await state.storage.getStore("blobs");
    if (!blobStore) {
      throw new Error("blobs storage domain is unavailable but a skill tree references it");
    }
    const hashes = Array.from(
      new Set(Object.values(tree.entries).map((entry) => entry.blobHash)),
    );
    const blobs = await blobStore.getMany(hashes);
    for (const [relPath, entry] of Object.entries(tree.entries)) {
      const target = resolve(skillDir, relPath);
      if (target !== skillDir && !target.startsWith(`${skillDir}${sep}`)) continue;
      const blob = blobs.get(entry.blobHash);
      if (!blob) continue;
      writeAgentFileSync(
        own,
        target,
        entry.encoding === "base64" ? Buffer.from(blob.content, "base64") : blob.content,
        writeOptions,
      );
    }
    return;
  }

  // Single-file upsert: render SKILL.md from the resolved snapshot.
  const skillFile = resolve(skillDir, "SKILL.md");
  const content = renderSkillMarkdown({
    name: resolved.name || resolved.id,
    description: resolved.description || `${resolved.id} skill`,
    license: resolved.license ?? null,
    body: (version?.instructions ?? resolved.instructions ?? "").trim(),
  });
  writeAgentFileSync(own, skillFile, content, writeOptions);
}

/**
 * Render a single-file SKILL.md from a resolved skill snapshot. Frontmatter
 * values are emitted as double-quoted YAML scalars (JSON string encoding is
 * valid YAML) — a description containing `: ` or quotes previously rendered
 * as an unquoted plain scalar, producing invalid YAML that made the skill
 * silently fail to load at agent build.
 */
export function renderSkillMarkdown(input: {
  name: string;
  description: string;
  license?: string | null;
  body: string;
}): string {
  return [
    "---",
    `name: ${JSON.stringify(input.name)}`,
    `description: ${JSON.stringify(input.description)}`,
    ...(input.license ? [`license: ${JSON.stringify(input.license)}`] : []),
    "---",
    "",
    `# ${input.name}`,
    "",
    input.body || "Describe how the agent should perform this skill.",
    "",
  ].join("\n");
}

/**
 * Operator-only: import legacy on-disk SKILL.md files into
 * `editor.skill` so existing attachments stop dangling after the
 * filesystem→editor switch. Idempotent — already-imported skill ids
 * (i.e. those present in `editor.skill`) are skipped, since importing
 * them again would create a meaningless new version that just mirrors
 * the current active version.
 */
export async function importTenantSkillsFromDisk(
  state: RuntimeState,
  legacyDir: string,
): Promise<{ imported: string[]; skipped: string[]; errors: Array<{ id: string; error: string }> }> {
  const { readdir } = await import("node:fs/promises");
  const imported: string[] = [];
  const skipped: string[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  const baseStat = await stat(legacyDir).catch(() => null);
  if (!baseStat?.isDirectory()) return { imported, skipped, errors };
  const entries = await readdir(legacyDir).catch(() => [] as string[]);
  for (const name of entries) {
    const id = normalizeSkillId(name);
    if (!id || id !== name) {
      skipped.push(name);
      continue;
    }
    try {
      const dir = resolve(legacyDir, id);
      const skillFile = resolve(dir, "SKILL.md");
      const fileStat = await stat(skillFile).catch(() => null);
      if (!fileStat?.isFile()) {
        skipped.push(id);
        continue;
      }
      const existing = await state.editor.skill.getById(id).catch(() => null);
      if (existing) {
        skipped.push(id);
        continue;
      }
      // Read SKILL.md so we can pull the description out of the frontmatter
      // if one was set; otherwise fall back to the id.
      const raw = await readFile(skillFile, "utf8");
      const description = parseFrontmatterDescription(raw) ?? `${id} skill`;
      const instructions = stripFrontmatter(raw).trim() || `# ${id}\n\n(imported)\n`;
      // If the legacy dir has more than just SKILL.md (i.e. a bundle),
      // publish via editor.skill.publish so the blob tree is captured;
      // otherwise the single-file create path is enough.
      const dirEntries = await readdir(dir).catch(() => [] as string[]);
      const hasBundle = dirEntries.some((entry) => entry !== "SKILL.md" && entry !== ".history");
      if (hasBundle) {
        // Seed the thin record first (publish() issues a snapshot-update
        // which only bumps an existing row), then copy this skill into a
        // temp layout `<tmp>/<skillId>/...` so publish() can walk it.
        await upsertEditorSkill(state, { skillId: id, description, instructions });
        const tempRoot = await mkdtempPlain("agent-os-skill-import-");
        try {
          const target = resolve(tempRoot, id);
          await mkdir(target, { recursive: true });
          await cp(dir, target, {
            recursive: true,
            filter: (src) => !basename(src).startsWith(".history"),
          });
          const source = new LocalSkillSource({ basePath: tempRoot });
          await state.editor.skill.publish(id, source, id);
        } finally {
          await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
        }
      } else {
        await upsertEditorSkill(state, { skillId: id, description, instructions });
      }
      imported.push(id);
    } catch (error) {
      errors.push({
        id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { imported, skipped, errors };
}

function parseFrontmatterDescription(raw: string): string | null {
  const match = raw.match(/^---\n([\s\S]*?)\n---/);
  const block = match?.[1];
  if (!block) return null;
  const descLine = block
    .split("\n")
    .find((line) => /^description:\s*/.test(line));
  if (!descLine) return null;
  return (
    unquoteFrontmatterScalar(descLine.replace(/^description:\s*/, "").trim()) ||
    null
  );
}

function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\n[\s\S]*?\n---\n?/, "");
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (typeof value === "string") return value || null;
  return null;
}

export { AGENT_SKILLS_PREFIX };
