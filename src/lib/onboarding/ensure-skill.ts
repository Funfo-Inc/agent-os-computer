import "server-only";

import { createHash } from "node:crypto";
import {
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  type RuntimeEditorAgent,
} from "@/lib/api/runtime-agents";
import { stampWorkspaceSkill } from "@/lib/api/workspace-skills";
import type { RuntimeSkillListEntry } from "@/lib/api/workspace-skills-index";
import type { Locale } from "@/lib/i18n/locales";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { onboardingSkill } from "./skill-copy";

type PublishedSkill = RuntimeSkillListEntry & { instructions: string };

export type OnboardingSkillDependencies = {
  request: (tenantId: string, path: string, init?: RequestInit) => Promise<unknown>;
  stamp: typeof stampWorkspaceSkill;
  saveAgent: typeof saveRuntimeAgent;
  mirrorAgents: typeof mirrorRuntimeAgents;
  shippedDigests: Record<Locale, readonly string[]>;
};

/**
 * `onboardingSkillDigest` of every text this module published before the
 * current `skill-copy.ts`. A tenant copy that still matches one was never
 * edited, so setup replaces it with the current text. Before changing the
 * copy, add the digest of the text being replaced (the pinned-digest test
 * prints it).
 */
export const SHIPPED_ONBOARDING_SKILL_DIGESTS: Record<Locale, readonly string[]> = {
  en: [
    "af1e5fc13be77ddd161252b848f60f38df00b203cb7de3d5df1bffce4ad7e513",
    "b63ed9c62ce84d096f99a70ee0164bc0320106764ffaa4619d4524f52f0dc783",
    "9aeb1d3517c5e5173b940d9b45bb7b3ff942c7a340e2435a7fe4c4a77eb5e871",
    "41f4768a6956bf10d7af6cc00f7bdd350c70a09fadf10944f2ce03c2fcbc20a5",
    "81e6842970c7c62ba26773a3fa7b38a60c3573be81cf1f2dd98878660a6cb27a",
  ],
  ja: [
    "ca15d43b737b2934f0fe793b3c4ce36db914de875b4ac2bff7fcce9b044053c2",
    "2426447247f48f538acf59d4cbfe31e3e445f4df0fca7503f099a3234907fd9b",
    "e57d083fd62f5b7388439c9048050a55bbec8ca80157e4e76a3f9677fb39ca64",
    "271a873a746e372bfaae3323ae287bb89fc3fb7cbb0c811a84c973647995a403",
    "d9fac632e6c38b18a93a54cb6207a5c2cdfd50e15b173e2143925a3eb85c2224",
  ],
  "zh-CN": [
    "b66d07b62eb7b61da523c8f985f9a426378e08b5ca189e917a47d02bbf630614",
    "9f7642185d72a1f61274d5d20c9823ac6b76ba740ab5ec4a4bae739e4d148e33",
    "b951f463eda3da81aa6d6af978ad53e002395691c1c4a2db178cdc5e0dd59e7c",
    "c241dae3a36a6139be63cab6438d27a986a24c01a5d4d3c9eb2913f0198baae3",
    "75ed0cf136e03d43953f8f0ac6199607495b3a46d89dfa952c710effb5208c63",
  ],
};

const defaults: OnboardingSkillDependencies = {
  request: tenantRuntimeApi,
  stamp: stampWorkspaceSkill,
  saveAgent: saveRuntimeAgent,
  mirrorAgents: mirrorRuntimeAgents,
  shippedDigests: SHIPPED_ONBOARDING_SKILL_DIGESTS,
};

export class OnboardingSkillConflict extends Error {
  constructor(public readonly skillId: string) {
    super(`onboarding_skill_conflict: ${skillId}`);
    this.name = "OnboardingSkillConflict";
  }
}

function normalized(value: string) {
  return value.replaceAll("\r\n", "\n").trim();
}

export function onboardingSkillDigest(copy: { description?: string | null; instructions: string }) {
  return createHash("sha256")
    .update(`${normalized(copy.description ?? "")}\0${normalized(copy.instructions)}`)
    .digest("hex");
}

async function readSkill(
  tenantId: string,
  locale: Locale,
  request: OnboardingSkillDependencies["request"],
): Promise<PublishedSkill | null> {
  const expected = onboardingSkill(locale);
  let response: unknown;
  try {
    response = await request(tenantId, `/admin/skills/${encodeURIComponent(expected.id)}`);
  } catch (error) {
    // A missing route, sleeping computer, or failed read is not permission to
    // overwrite a skill. Only the API's explicit skill-not-found is absence.
    if (error instanceof RuntimeHttpError && error.status === 404) {
      let body: { error?: unknown } | null = null;
      try { body = JSON.parse(error.bodyText); } catch { /* Preserve the original error below. */ }
      if (body?.error === "skill not found") return null;
    }
    throw error;
  }
  const skill = (response as { skill?: PublishedSkill } | null)?.skill;
  if (!skill || skill.id !== expected.id || typeof skill.instructions !== "string") {
    throw new Error("onboarding_skill_read_failed");
  }
  return skill;
}

/** `outdated` is an unedited copy of an earlier managed text. */
function copyStatus(
  skill: PublishedSkill,
  locale: Locale,
  shippedDigests: OnboardingSkillDependencies["shippedDigests"],
): "ready" | "outdated" | "customized" {
  const digest = onboardingSkillDigest(skill);
  if (digest === onboardingSkillDigest(onboardingSkill(locale))) return "ready";
  return shippedDigests[locale].includes(digest) ? "outdated" : "customized";
}

/** Read-only operator preflight; a retrofit still requires a managed copy. */
export async function inspectOnboardingSkill(
  tenantId: string,
  locale: Locale,
  dependencies: Partial<OnboardingSkillDependencies> = {},
): Promise<{ id: string; status: "missing" | "ready" | "outdated" }> {
  const deps = { ...defaults, ...dependencies };
  const id = onboardingSkill(locale).id;
  const skill = await readSkill(tenantId, locale, deps.request);
  if (!skill) return { id, status: "missing" };
  const status = copyStatus(skill, locale, deps.shippedDigests);
  if (status === "customized") throw new OnboardingSkillConflict(id);
  return { id, status };
}

/**
 * Publish before attaching, and replace an unedited earlier text. Once edited,
 * the skill belongs to the tenant: reuse it unchanged so their edits never
 * prevent another member's setup.
 */
export async function ensureOnboardingSkill(
  tenantId: string,
  locale: Locale,
  dependencies: Partial<OnboardingSkillDependencies> = {},
): Promise<string> {
  const deps = { ...defaults, ...dependencies };
  const expected = onboardingSkill(locale);
  let skill = await readSkill(tenantId, locale, deps.request);
  if (!skill || copyStatus(skill, locale, deps.shippedDigests) === "outdated") {
    // Publishing an existing id adds a version and reaches attached agents.
    await deps.request(tenantId, "/admin/skills", {
      method: "POST",
      body: JSON.stringify({
        skillId: expected.id,
        description: expected.description,
        instructions: expected.instructions,
      }),
    });
    skill = await readSkill(tenantId, locale, deps.request);
    if (!skill) throw new Error("onboarding_skill_publish_verification_failed");
    if (copyStatus(skill, locale, deps.shippedDigests) !== "ready") {
      throw new OnboardingSkillConflict(expected.id);
    }
  }
  // The runtime names a skill after its id; the library shows the localized title.
  await deps.stamp(tenantId, { ...skill, name: expected.name }, { source: "default" });
  return expected.id;
}

/**
 * Retrofit a verified member's existing Agent Manager without re-seeding it.
 * The caller checks ownership/bindings; this helper changes only skill_names,
 * preserves every existing attachment, and never revives an archived agent.
 */
export async function attachOnboardingSkillToAgent(
  input: { tenantId: string; agentSlug: string; locale: Locale },
  dependencies: Partial<OnboardingSkillDependencies> = {},
): Promise<RuntimeEditorAgent> {
  const deps = { ...defaults, ...dependencies };
  const readAgent = async () => {
    const response = await deps.request(
      input.tenantId,
      `/admin/editor/agents/${encodeURIComponent(input.agentSlug)}`,
    ) as { agent?: RuntimeEditorAgent };
    const agent = response.agent;
    if (!agent || agent.slug !== input.agentSlug || agent.status !== "published") {
      throw new Error("onboarding_agent_not_available");
    }
    return agent;
  };
  await readAgent();
  const skillId = await ensureOnboardingSkill(input.tenantId, input.locale, deps);
  // Publishing/indexing may take time. Merge the latest list after that work,
  // not a snapshot taken before it. The editor API has no conditional PATCH.
  const agent = await readAgent();
  const attached = agent.skill_names ?? [];
  if (attached.includes(skillId)) {
    // Repair a lost mirror response from an earlier successful attachment.
    const mirrored = await deps.mirrorAgents(input.tenantId, [agent]);
    if (!mirrored.ok) throw new Error(`onboarding_skill_mirror_failed: ${mirrored.error}`);
    return agent;
  }
  const saved = await deps.saveAgent(
    input.tenantId,
    { skill_names: [...new Set([...attached, skillId])] },
    "PATCH",
    input.agentSlug,
  );
  if (!saved.ok) throw new Error(`onboarding_skill_attach_failed: ${saved.error}`);
  if (saved.agent.slug !== input.agentSlug || !saved.agent.skill_names?.includes(skillId)) {
    throw new Error("onboarding_skill_attach_verification_failed");
  }
  const mirrored = await deps.mirrorAgents(input.tenantId, [saved.agent]);
  if (!mirrored.ok) throw new Error(`onboarding_skill_mirror_failed: ${mirrored.error}`);
  return saved.agent;
}
