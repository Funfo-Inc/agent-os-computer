/**
 * Boot-time bootstrap for built-in default skills.
 *
 * The runtime tarball ships a small `<runtime>/default-skills/<id>/SKILL.md`
 * tree (e.g. `xlsx`) that we want every tenant to have available out of
 * the box. This module publishes those default skills into the
 * `editor.skill` namespace on each boot if they aren't already there.
 *
 * Idempotent across reboots, but content-aware across image upgrades:
 * we fingerprint each baked default-skill directory and record it in a
 * marker file on the volume. A reboot on the same image is a no-op (the
 * fingerprint matches, so we don't churn the version history); a reboot
 * on an image whose baked content changed republishes that skill and
 * refreshes the on-disk copies of every agent it's attached to.
 *
 * NOTE: This intentionally does NOT touch user-data skills that may
 * still live on disk from before the editor.skill migration. Those are
 * handled separately by `POST /admin/skills/import`, which is operator-
 * triggered so existing tenant deployments can roll forward at their
 * own pace.
 */
import { LocalSkillSource } from "@mastra/core/workspace";
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { RuntimeState } from "./agents.js";
import { tenantSharedSkillsPath } from "./config.js";
import { getProjectIndexStore } from "./projects/store.js";
import {
  agentsAttachedToSkill,
  agentSkillNamesWithBundles,
  AGENT_MANAGER_AUTO_SKILL_IDS,
  BASE_AUTO_SKILL_IDS,
  deleteEditorSkill,
  materializeAttachedSkillsForAgent,
  MEMBERSHIP_AUTO_SKILL_IDS,
  normalizeSkillId,
  sweepSkillFromAllAgents,
  syncBaseSkillsForAgent,
  syncMembershipSkillsForAgent,
  unquoteFrontmatterScalar,
  upsertEditorSkill,
} from "./skill-editor.js";

const RUNTIME_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_TENANT_SKILLS_DIR = resolve(RUNTIME_DIR, "default-skills");

// Marker file on the persistent volume recording the content fingerprint we
// last published for each default skill. Lets boot detect when a baked default
// skill's content changed (new image) and republish only then — instead of the
// old "publish once, never again" rule, which stranded tenants on a stale (or
// corrupt) version after we fixed the bundled content.
const FINGERPRINT_FILE = ".funfo-default-skill-fingerprints.json";

/**
 * Default skills we used to bake into the image and have since retired.
 * On boot each one is torn down on the tenant: the `editor.skill` row we
 * published is deleted, the materialized copy is swept from every agent that
 * still lists it, and the fingerprint marker is dropped (which is also what
 * makes later boots skip this pass entirely). Agent records keep their now-
 * dangling attachment key on purpose — `materializeAttachedSkillsForAgent`
 * silently skips names that don't resolve, and stripping the key would mean
 * rewriting every agent snapshot from boot, a full-overwrite path we avoid.
 * An operator-customized copy under the legacy `<root>/skills/<id>` layout is
 * never touched. A retired id must never be reused for a new default skill.
 *
 * latex-to-html (retired in 0.49.0): its LaTeXML toolchain left the image —
 * LaTeX conversion is no longer a default capability; tenants who need one
 * can pip-install a converter into a venv.
 *
 * funfo-platform (retired in 0.158.0): renamed to `agent-os-platform` with the
 * product, which reaches every agent as a base skill (`BASE_AUTO_SKILL_IDS`),
 * so the `funfo-platform` keys the seeded roster still lists are left dangling
 * with nothing lost.
 *
 * project-slides (retired in 0.177.0): the Markdown slide Page format it
 * taught left the app. Decks are now a `.pptx` (`pptx`) or a self-contained
 * HTML deck (`html-design`); legacy `format: slides` Pages read as flowing
 * Pages. It arrived through Project membership, not `skill_names`.
 */
export const RETIRED_DEFAULT_SKILL_IDS: readonly string[] = [
  "latex-to-html",
  "funfo-platform",
  "project-slides",
];

/**
 * True for a skill that ships in the image (`default-skills/<id>`). The next
 * image that changes one republishes it over whatever is stored here, so a
 * file changed in place (`skill_file_edit`) would disappear without notice.
 */
export async function isBakedDefaultSkill(skillId: string): Promise<boolean> {
  const id = normalizeSkillId(skillId);
  if (!id) return false;
  const skillFile = await stat(resolve(DEFAULT_TENANT_SKILLS_DIR, id, "SKILL.md")).catch(() => null);
  return Boolean(skillFile?.isFile());
}

/**
 * Publish runtime-shipped default skills (e.g. `xlsx`, `zengin`) into
 * editor.skill on boot, (re)publishing whenever the baked content changed.
 *
 * Per skill:
 *   1. Compute a content fingerprint of the baked directory. If the skill
 *      already exists AND the fingerprint matches the marker we recorded
 *      last time, do nothing — a same-image reboot is a no-op.
 *   2. If the operator has a SKILL.md for the same id under the legacy
 *      `<root>/skills/<id>/SKILL.md` layout, stay out of the way. That's
 *      almost certainly a tenant customization — let the operator migrate
 *      explicitly via `/admin/skills/import` or delete the legacy dir.
 *   3. Otherwise (new skill, or baked content changed), publish. When the
 *      skill already existed this creates a new active version, so we also
 *      re-materialize the on-disk copy for every agent it's attached to —
 *      otherwise those agents keep reading the previous version's files.
 */
export async function ensureDefaultTenantSkillsInEditor(
  state: RuntimeState,
): Promise<void> {
  const sourceStat = await stat(DEFAULT_TENANT_SKILLS_DIR).catch(() => null);
  if (!sourceStat?.isDirectory()) return;

  const legacyDir = tenantSharedSkillsPath(state.env.root);
  const markerPath = resolve(state.env.root, FINGERPRINT_FILE);
  const fingerprints = await loadFingerprints(markerPath);
  let markersDirty = false;

  markersDirty =
    (await retireDefaultSkills(state, fingerprints, legacyDir)) || markersDirty;

  const entries = await readdir(DEFAULT_TENANT_SKILLS_DIR).catch(() => [] as string[]);
  const source = new LocalSkillSource({ basePath: DEFAULT_TENANT_SKILLS_DIR });
  for (const entry of entries) {
    const id = normalizeSkillId(entry);
    if (!id || id !== entry) continue;
    const dir = resolve(DEFAULT_TENANT_SKILLS_DIR, id);
    const dirStat = await stat(dir).catch(() => null);
    if (!dirStat?.isDirectory()) continue;
    const skillFile = resolve(dir, "SKILL.md");
    const skillFileStat = await stat(skillFile).catch(() => null);
    if (!skillFileStat?.isFile()) continue;

    const fingerprint = await fingerprintSkillDir(dir);
    const existing = await state.editor.skill.getById(id).catch(() => null);
    // Up to date: skill present and the baked content matches what we last
    // published. (A missing marker forces a one-time republish, which is how
    // a corrupt or pre-marker version gets healed.)
    if (existing && fingerprints[id] === fingerprint) continue;

    const legacySkillStat = await stat(resolve(legacyDir, id, "SKILL.md")).catch(
      () => null,
    );
    if (legacySkillStat?.isFile()) {
      // Operator has a custom version of this default skill on disk.
      // Let them migrate explicitly via `/admin/skills/import`.
      continue;
    }

    try {
      const dirEntries = await readdir(dir).catch(() => [] as string[]);
      const isMultiFile = dirEntries.some((name) => name !== "SKILL.md");

      // Seed/refresh the thin record via `upsertEditorSkill` first so the
      // SKILL.md body lands as a version *and* `activeVersionId` gets linked
      // (the raw `editor.skill.create` doesn't auto-link the active version).
      // `editor.skill.publish()` (next, for bundles) issues a snapshot update
      // that the storage layer reads as "create a new version" — but only
      // when a row already exists, so the seed must come first.
      const raw = await readFile(skillFile, "utf8");
      const { description, instructions } = parseDefaultSkillMd(raw, id);
      await upsertEditorSkill(state, {
        skillId: id,
        description,
        instructions,
      });
      if (isMultiFile) {
        await state.editor.skill.publish(id, source, id);
      }

      // Republished an existing skill → its active version changed, but each
      // attached agent's on-disk skill dir still holds the old version's
      // files. Refresh them so the new content (e.g. the fixed dataset) is
      // what the agent actually reads. New skills have no attachments yet.
      if (existing) {
        await rematerializeAgentsAttachedTo(state, id);
      }
      // Membership-implied skills have no `skills` entry to find them by, so
      // the sweep above misses them entirely. They also can't be handled by the
      // agent-build path alone: `createRuntimeState` builds every agent BEFORE
      // this bootstrap runs, so on a fresh volume (or the first boot of an
      // image that adds one) the skill did not yet exist when the agents were
      // constructed. Push it to the members here — including for a brand-new
      // skill, which is exactly that case.
      if (MEMBERSHIP_AUTO_SKILL_IDS.includes(id)) {
        await syncMembershipSkillsForAllAgents(state);
      }
      // Base skills have the same two problems (no `skills` entry to find them
      // by; agents built before this publish) minus the membership question —
      // every published agent gets the fresh copy.
      // An Agent Manager's role skills ride the same sync, which lays down
      // each agent's base skills plus — by slug — its role skills.
      if (BASE_AUTO_SKILL_IDS.includes(id) || AGENT_MANAGER_AUTO_SKILL_IDS.includes(id)) {
        await syncBaseSkillsForAllAgents(state);
      }

      fingerprints[id] = fingerprint;
      markersDirty = true;
    } catch (error) {
      // A single bad default skill should not break the runtime boot.
      // Log loudly so the operator can investigate, but keep going.
      console.warn(
        `[skill-bootstrap] failed to publish default skill ${id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  if (markersDirty) {
    await writeFile(markerPath, `${JSON.stringify(fingerprints, null, 2)}\n`).catch(
      (error) => {
        // Losing the marker only costs a redundant republish next boot.
        console.warn(
          `[skill-bootstrap] failed to write fingerprint marker: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      },
    );
  }
}

/**
 * Tear down retired default skills on this tenant (see
 * `RETIRED_DEFAULT_SKILL_IDS` for the contract). Gated on the skill row or
 * our fingerprint marker still existing, so a fully-retired tenant pays one
 * `getById` miss per retired id and nothing else. Returns whether
 * `fingerprints` was mutated.
 */
async function retireDefaultSkills(
  state: RuntimeState,
  fingerprints: Record<string, string>,
  legacyDir: string,
): Promise<boolean> {
  let dirty = false;
  for (const id of RETIRED_DEFAULT_SKILL_IDS) {
    const existing = await state.editor.skill.getById(id).catch(() => null);
    if (!existing && !(id in fingerprints)) continue;

    const legacySkillStat = await stat(resolve(legacyDir, id, "SKILL.md")).catch(
      () => null,
    );
    if (legacySkillStat?.isFile()) {
      // Operator keeps a customized on-disk copy — leave the skill alone and
      // only drop our marker so the publish loop's absence never matters.
      if (id in fingerprints) {
        delete fingerprints[id];
        dirty = true;
      }
      continue;
    }

    try {
      const attached = await agentsAttachedToSkill(state, id);
      if (existing) await deleteEditorSkill(state, id);
      // Sweep the materialized copies ourselves, from every agent: the
      // per-agent sweep in `materializeAttachedSkillsForAgent` keeps dirs for
      // every name the agent still lists (dangling or not), and a
      // membership-implied copy (`project-slides`) sits on agents that never
      // listed it, where nothing revisits it until the agent's next update.
      await sweepSkillFromAllAgents(state.env.root, id).catch(() => undefined);
      if (attached.length > 0) {
        console.warn(
          `[skill-bootstrap] retired default skill ${id}; still listed (harmlessly) by: ${attached.join(", ")}`,
        );
      }
      if (id in fingerprints) {
        delete fingerprints[id];
        dirty = true;
      }
    } catch (error) {
      // Keep the marker so the next boot retries the teardown.
      console.warn(
        `[skill-bootstrap] failed to retire default skill ${id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return dirty;
}

/**
 * Version of the publish pipeline itself (parseDefaultSkillMd +
 * renderSkillMarkdown), folded into the fingerprint. The published output
 * depends on the parser as much as on the source bytes — bump this when the
 * pipeline's output changes for unchanged sources, so every tenant
 * republishes and rematerializes once at next boot. v2: descriptions are
 * properly unescaped on parse and YAML-quoted on render (previously a
 * quoted description containing `: "` materialized as invalid YAML and the
 * skill silently failed to load). v3: `upsertEditorSkill` now moves
 * `activeVersionId` to the version it just wrote — before that fix a
 * single-file republish left the pointer on the OLD version, so tenants kept
 * resolving stale content (the `agent-profile` redesign never activated);
 * the bump forces one republish everywhere so the pointer heals.
 */
const PUBLISH_PIPELINE_VERSION = "3";

/**
 * SHA-256 over every file in a baked skill directory (relative path + bytes,
 * in sorted-path order) so a change to SKILL.md OR any reference/script file
 * yields a new fingerprint. Binary-safe (hashes raw bytes), so it also catches
 * a dataset refresh. Salted with PUBLISH_PIPELINE_VERSION so parser/renderer
 * fixes propagate to already-seeded tenants.
 */
async function fingerprintSkillDir(dir: string): Promise<string> {
  const files: Array<[string, Buffer]> = [];
  async function walk(current: string, rel: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true }).catch(
      () => [] as Dirent[],
    );
    for (const entry of entries) {
      const abs = resolve(current, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(abs, relPath);
      } else if (entry.isFile()) {
        files.push([relPath, await readFile(abs)]);
      }
    }
  }
  await walk(dir, "");
  files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const hash = createHash("sha256");
  hash.update(`pipeline:${PUBLISH_PIPELINE_VERSION}`);
  hash.update("\0");
  for (const [relPath, bytes] of files) {
    hash.update(relPath);
    hash.update("\0");
    hash.update(createHash("sha256").update(bytes).digest());
  }
  return hash.digest("hex");
}

async function loadFingerprints(markerPath: string): Promise<Record<string, string>> {
  try {
    const raw = await readFile(markerPath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * Re-materialize every published agent that has `skillId` attached, so their
 * on-disk skill dir reflects the just-republished active version. Re-runs the
 * agent's FULL skill list (not just this id) because
 * `materializeAttachedSkillsForAgent` also sweeps stale dirs.
 */
async function rematerializeAgentsAttachedTo(
  state: RuntimeState,
  skillId: string,
): Promise<void> {
  const { agents } = await state.editor.agent
    .listResolved({ perPage: false, status: "published" })
    .catch(() => ({ agents: [] as Array<{ id: string; skills?: unknown }> }));
  for (const agent of agents) {
    // With its bundles made whole: a skill an agent holds through a bundle is
    // refreshed too, and the full list keeps the sweep from dropping it.
    const skillNames = agentSkillNamesWithBundles(agent);
    if (!skillNames.some((key) => normalizeSkillId(key) === skillId)) continue;
    await materializeAttachedSkillsForAgent(state, agent.id, skillNames).catch(
      (error) => {
        console.warn(
          `[skill-bootstrap] failed to re-materialize ${skillId} for agent ${agent.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      },
    );
  }
}

/**
 * Push the membership-implied skills to every published agent, laying them down
 * for Project members and sweeping them from the rest. Unlike
 * `rematerializeAgentsAttachedTo` this cannot filter by `skills` — the whole
 * point of these skills is that no agent lists them — so it visits all agents
 * and lets each one's membership decide.
 */
async function syncMembershipSkillsForAllAgents(state: RuntimeState): Promise<void> {
  const { agents } = await state.editor.agent
    .listResolved({ perPage: false, status: "published" })
    .catch(() => ({ agents: [] as Array<{ id: string; skills?: unknown }> }));
  for (const agent of agents) {
    const record = Array.isArray(agent.skills)
      ? (agent.skills[0] as { value?: Record<string, unknown> } | undefined)?.value
      : (agent.skills as Record<string, unknown> | undefined);
    const memberships = await getProjectIndexStore(state.env.root)
      .agentMemberships(agent.id)
      .catch(() => []);
    await syncMembershipSkillsForAgent(
      state,
      agent.id,
      memberships.length > 0,
      Object.keys(record ?? {}),
    ).catch((error) => {
      console.warn(
        `[skill-bootstrap] failed to sync membership skills for agent ${agent.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }
}

/**
 * Push the base skills to every published agent (an archived agent picks them
 * up on its next build, when it comes back).
 */
async function syncBaseSkillsForAllAgents(state: RuntimeState): Promise<void> {
  const { agents } = await state.editor.agent
    .listResolved({ perPage: false, status: "published" })
    .catch(() => ({ agents: [] as Array<{ id: string }> }));
  for (const agent of agents) {
    await syncBaseSkillsForAgent(state, agent.id).catch((error) => {
      console.warn(
        `[skill-bootstrap] failed to sync base skills for agent ${agent.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }
}

export function parseDefaultSkillMd(
  raw: string,
  fallbackId: string,
): { description: string; instructions: string } {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  const rawValue = match
    ? match[1]
        ?.split("\n")
        .find((line) => /^description:\s*/.test(line))
        ?.replace(/^description:\s*/, "")
        .trim() ?? ""
    : "";
  const description = unquoteFrontmatterScalar(rawValue) || `${fallbackId} skill`;
  const instructions = match ? raw.replace(/^---\n[\s\S]*?\n---\n?/, "") : raw;
  return {
    description,
    instructions: instructions.trim() || `# ${fallbackId}\n`,
  };
}
