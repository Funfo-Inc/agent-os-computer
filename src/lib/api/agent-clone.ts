import { userVersionEditor } from "./version-editor";
import "server-only";

import { ownedAgentName } from "@/lib/agents/owned-agent-name";
import type { TenantRole } from "@/lib/agents/run-access";
import {
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  type ApiAgent,
} from "@/lib/api/runtime-agents";
import { runnableSubagentSlugs } from "@/lib/api/subagent-guard";
import { ownerIdentity } from "@/lib/api/user-display-name";
import { type Locale } from "@/lib/i18n/locales";
import { cloneSlugHint, randomAgentSlug } from "@/lib/mastra/agent-slugs";
import { DEFAULT_LEADER_MODEL } from "@/lib/mastra/default-agents";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The snapshot of a source agent's config we copy into a clone. */
type CloneSource = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  model: string | null;
  instructions: string | null;
  tool_names: string[] | null;
  mcp_client_ids: string[] | null;
  skill_names: string[] | null;
  subagent_slugs: string[] | null;
  skillsFormat: string | null;
  profile_html: string | null;
  run_visibility: string | null;
  owner_user_id: string | null;
  cloneable: boolean | null;
};

async function freshAgentSlug(tenantId: string, hint?: string): Promise<string> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(error.message);
  const used = new Set<string>(
    (data ?? []).map((row) => row.slug).filter((s): s is string => Boolean(s)),
  );
  // The hint wins when it's free — deterministic and recognizably related to
  // the source. When taken (e.g. the same user forking the same family twice),
  // a short counter keeps the family resemblance; the random roster name is
  // the last resort.
  if (hint) {
    if (!used.has(hint)) return hint;
    for (let n = 2; n <= 20; n += 1) {
      const numbered = `${hint}-${n}`;
      if (!used.has(numbered)) return numbered;
    }
  }
  return randomAgentSlug(used);
}

// The clone's display name: "<cloner>'s <source name>" in the CLONER's
// locale — the clone sits next to its source in workspace lists, and WHOSE
// copy it is is the fact that tells them apart. The possessive itself is
// `ownedAgentName`, shared with the specialist installer so a cloned agent and
// an installed one are named the same way. The "(clone)" suffix remains only as
// the fallback for the rare user with no resolvable display name.
const CLONE_NAME_SUFFIX: Record<Locale, (name: string) => string> = {
  en: (name) => `${name} (clone)`,
  ja: (name) => `${name}（クローン）`,
  "zh-CN": (name) => `${name}（克隆）`,
};

export type CloneAgentOptions = {
  /**
   * Keep the source's exact name instead of appending the "(clone)" suffix.
   * Use where the clone doesn't sit next to its source in the same list
   * (e.g. the embed member surface, where the member only ever sees their
   * own copy).
   */
  keepSourceName?: boolean;
  /**
   * Preferred slug for the clone; used when free, else numbered (`-2`, `-3`…),
   * else a random roster name. Defaults to `cloneSlugHint(source.slug, userId)`.
   */
  slugHint?: string;
  /**
   * The cloning user's workspace role, when the caller already knows it. Only
   * affects which agents the clone may keep as subagents (the 'admins'
   * visibility tier); omitted means "treat as a plain member", the safe read
   * for surfaces with no role in hand (e.g. the embed lane).
   */
  callerRole?: TenantRole | null;
};

/**
 * Clone an agent: take a ONE-TIME independent snapshot of `sourceIdOrSlug`'s
 * config into a brand-new agent owned by `userId` and PRIVATE to them.
 *
 * What's copied (the blueprint): name, description, model, instructions,
 * tool_names, mcp_client_ids, skill_names, subagent_slugs, skillsFormat, and
 * the profile card (profile_html) — read from the Supabase mirror, which
 * holds the source's last published config.
 *
 * What's intentionally NOT copied: the source's CLI login / credentials (the
 * clone gets a fresh slug -> a fresh per-agent CLI home, so the cloner
 * re-authenticates their own), chat memory/threads, API keys, and channel
 * connections. None of those exist for a brand-new agent. MCP connections are
 * per-agent (docs/plans/per-agent-auth.md): `mcp_client_ids` is blueprint
 * (which servers/tools), but the OAuth connection rows in `agent_mcp_servers`
 * stay behind — and because the clone records `cloned_from_agent_id`, the
 * token mint refuses every legacy fallback for it, so the clone reads (and
 * is) unconnected until someone authorizes it on its own Connections tab.
 *
 * Any workspace member may clone any PUBLIC agent; this is the member path
 * for "encourage agent creation". A PRIVATE agent is cloneable only by its
 * owner, or by anyone once the owner opts in to blueprint sharing
 * (`agents.cloneable`) — which shares the config, never the auth: the clone
 * arrives un-authed and the cloner connects their own accounts.
 */
// Mirrors the runtime's `normalizeSkillId` (skill-editor.ts): agent snapshots
// may carry legacy `skills/<id>` / `shared/skills/<id>` refs that still
// resolve — compare against the library in canonical form, never literally.
function normalizeSkillRef(ref: string): string {
  let id = ref.trim();
  if (id.startsWith("shared/skills/")) id = id.slice("shared/skills/".length);
  else if (id.startsWith("skills/")) id = id.slice("skills/".length);
  if (id.endsWith("/SKILL.md")) id = id.slice(0, -"/SKILL.md".length);
  return id;
}

/**
 * Keep only skill refs that resolve in the destination tenant's library.
 * `skill_names` are opaque strings copied between agent rows; a ref that
 * doesn't exist in the destination runtime silently does nothing there.
 * Same-tenant clones always pass (the library is tenant-wide, so the
 * source's refs exist by construction) — this makes the invariant explicit
 * before any cross-tenant copy path ships, and logs anything dropped.
 * Never blocks the clone: if the library can't be read, refs copy as-is.
 */
async function resolvableSkillNames(
  tenantId: string,
  skillNames: string[],
): Promise<string[]> {
  if (skillNames.length === 0) return skillNames;
  try {
    const body = await tenantRuntimeApi<{ skills?: Array<{ id?: unknown }> }>(
      tenantId,
      "/admin/skills",
    );
    const available = new Set(
      (body.skills ?? [])
        .map((s) => (typeof s.id === "string" ? s.id : ""))
        .filter(Boolean),
    );
    const kept = skillNames.filter((ref) => available.has(normalizeSkillRef(ref)));
    if (kept.length < skillNames.length) {
      console.warn(
        "[agent-clone] dropping skill refs that don't resolve in the destination library",
        skillNames.filter((ref) => !available.has(normalizeSkillRef(ref))),
      );
    }
    return kept;
  } catch (err) {
    // Library unreadable (agent computer asleep/pre-editor.skill 404) — don't gate
    // the clone on it; unresolved refs are inert.
    if (!(err instanceof RuntimeHttpError && err.status === 404)) {
      console.warn("[agent-clone] skill library check skipped", err);
    }
    return skillNames;
  }
}

/**
 * Subagent slugs the clone may keep — the cloning user's run access applied to
 * the source's roster, warning about what it drops (same shape as
 * `resolvableSkillNames`).
 */
async function keptSubagentSlugs(
  tenantId: string,
  userId: string,
  callerRole: TenantRole | null | undefined,
  slugs: string[],
): Promise<string[]> {
  const kept = await runnableSubagentSlugs({ tenantId, userId, callerRole, slugs });
  if (kept.length < slugs.length) {
    console.warn(
      "[agent-clone] dropping subagents the cloning member can't run",
      slugs.filter((slug) => !kept.includes(slug)),
    );
  }
  return kept;
}

export async function cloneAgent(
  tenantId: string,
  userId: string,
  sourceIdOrSlug: string,
  opts: CloneAgentOptions = {},
): Promise<
  | { ok: true; agent: ApiAgent }
  | { ok: false; status: 403 | 404 | 500 | 502; error: string }
> {
  const admin = supabaseAdmin();

  let query = admin
    .from("agents")
    .select(
      "id, slug, name, description, model, instructions, tool_names, mcp_client_ids, skill_names, subagent_slugs, skillsFormat, profile_html, run_visibility, owner_user_id, cloneable",
    )
    .eq("tenant_id", tenantId);
  query = UUID_RE.test(sourceIdOrSlug)
    ? query.eq("id", sourceIdOrSlug)
    : query.eq("slug", sourceIdOrSlug);
  const { data: source, error: sourceError } = await query.maybeSingle<CloneSource>();
  if (sourceError) return { ok: false, status: 500, error: sourceError.message };
  if (!source) return { ok: false, status: 404, error: "agent not found" };
  // Public agents are always cloneable; a private agent only when its owner
  // opted in to blueprint sharing (`cloneable`). The owner's own clones pass
  // either way — their agent, their copy.
  if (
    source.run_visibility === "private" &&
    !source.cloneable &&
    source.owner_user_id !== userId
  ) {
    return {
      ok: false,
      status: 403,
      error: "this private agent isn't shared for cloning",
    };
  }

  // Default the slug to `<family-base>-<caller-hash>` (same convention as the
  // per-member default roster's `assistant-<hash>`): the clone stays
  // recognizably related to its source without growing a segment per fork
  // generation — forking `zengin-c639fcc9` hints `zengin-<hash>`, not
  // `zengin-c639fcc9-<hash>`. `cloned_from_agent_id` remains the authoritative
  // lineage link; when the hint is taken, freshAgentSlug appends `-2`/`-3`…
  // before falling back to a random roster name.
  const slug = await freshAgentSlug(
    tenantId,
    opts.slugHint ?? cloneSlugHint(source.slug, userId),
  );
  // The name is stored data written once at clone time (nothing re-renders
  // it per viewer), so it's rendered in the cloner's locale.
  let name = source.name;
  if (!opts.keepSourceName) {
    const { displayName: owner, locale } = await ownerIdentity(userId);
    name = owner
      ? ownedAgentName(locale, owner, source.name)
      : CLONE_NAME_SUFFIX[locale](source.name);
  }
  const save = await saveRuntimeAgent(
    tenantId,
    {
      slug,
      name,
      description: source.description ?? undefined,
      instructions: source.instructions ?? "",
      model: source.model ?? DEFAULT_LEADER_MODEL,
      tool_names: source.tool_names ?? [],
      mcp_client_ids: source.mcp_client_ids ?? [],
      skill_names: await resolvableSkillNames(tenantId, source.skill_names ?? []),
      // The clone belongs to whoever took it, so its roster can only keep the
      // agents THEY may run: copying a delegation to someone else's private
      // agent would let the clone read through it. Dropped like an unresolvable
      // skill ref rather than failing the clone.
      subagent_slugs: await keptSubagentSlugs(
        tenantId,
        userId,
        opts.callerRole,
        source.subagent_slugs ?? [],
      ),
      skillsFormat: source.skillsFormat ?? "xml",
      // The profile card is blueprint, not credential — the clone does the
      // same job, so it keeps the same visual introduction.
      ...(source.profile_html ? { profileHtml: source.profile_html } : {}),
      status: "published",
    },
    "POST",
    undefined,
    await userVersionEditor(userId),
  );
  if (!save.ok) return { ok: false, status: 502, error: save.error };

  const mirror = await mirrorRuntimeAgents(tenantId, [save.agent]);
  if (!mirror.ok) return { ok: false, status: 500, error: mirror.error };

  // Control-plane fields the runtime mirror doesn't write: the clone is owned by
  // and private to its creator, and records its provenance (snapshot, not synced).
  const { error: updateError } = await admin
    .from("agents")
    .update({
      owner_user_id: userId,
      run_visibility: "private",
      cloned_from_agent_id: source.id,
    })
    .eq("tenant_id", tenantId)
    .eq("slug", save.agent.slug);
  if (updateError) return { ok: false, status: 500, error: updateError.message };

  return {
    ok: true,
    agent: {
      ...save.agent,
      id: save.agent.id ?? save.agent.slug,
      status: "active",
      kind: "standard",
      run_visibility: "private",
      owner_user_id: userId,
      cloned_from_agent_id: source.id,
      is_owner: true,
      can_run: true,
    },
  };
}
