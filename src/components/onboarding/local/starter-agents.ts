import { specialistsOfferedIn } from "@/lib/specialists/local-edition";

/**
 * The agents the welcome's last screen introduces as already here, from what
 * the agent computer lists. No I/O, so the tests run it directly;
 * `agents-step.tsx` does the asking and the drawing.
 *
 * Every person starts with an Agent Manager, a Project Manager and Browser Ben
 * (`memberAgents`, `SEEDED_SPECIALIST_SLUGS`). Two coding agents join them
 * when the Mac calls for them:
 *
 * - Codex Ada, when the Mac's Codex is signed in to a ChatGPT plan, whichever
 *   model is chosen for the agents (`macCallsForAda`). Choosing the plan at
 *   the model step adds Ada too (`codex-specialist-auto-enable.ts`).
 * - Claude Code Cody, when the Mac has the Claude Code CLI (`macCallsForCody`).
 *
 * The welcome asks for both when the model step opens (`local-starters` route).
 *
 * Either is usually still on its way when this screen opens, and is marked so
 * until the agent computer lists it.
 */
export type StarterKey = "agent-manager" | "project-manager" | "codex" | "claude-code" | "browser";

export type StarterAgent = {
  key: StarterKey;
  /**
   * What the avatar is drawn from: the real agent's handle when the agent
   * computer lists it, so the face is the one the app shows everywhere else,
   * and the bare key until then.
   */
  avatarSlug: string;
  /** `adding`: chosen, and not on the agent computer yet. */
  state: "here" | "adding";
};

/** The order they are introduced in: the two managers, the two that write code, the browser. */
const ORDER: readonly StarterKey[] = ["agent-manager", "project-manager", "codex", "claude-code", "browser"];

/** `agent-manager-9a4e6c7f` is the person's `agent-manager`. */
function isInstanceOf(handle: string, key: StarterKey): boolean {
  const slug = handle.replace(/^@/, "").trim().toLowerCase();
  return slug === key || slug.startsWith(`${key}-`);
}

export function starterAgents({
  handles,
  codexOnTheWay,
  codyOnTheWay,
}: {
  /** The handles the agent computer lists, or null while that is unknown. */
  handles: readonly string[] | null;
  /** The Mac's Codex is signed in to a ChatGPT plan, so Codex Ada is being added or already is. */
  codexOnTheWay: boolean;
  /** The Mac has Claude Code, so Claude Code Cody is being added or already is. */
  codyOnTheWay: boolean;
}): StarterAgent[] {
  const onTheWay: Record<StarterKey, boolean> = {
    // The three every person is seeded with are there before the list is read.
    "agent-manager": true,
    "project-manager": true,
    browser: true,
    codex: codexOnTheWay,
    "claude-code": codyOnTheWay,
  };
  const seeded = new Set<StarterKey>(["agent-manager", "project-manager", "browser"]);
  const starters: StarterAgent[] = [];
  for (const key of ORDER) {
    const found = handles?.find((handle) => isInstanceOf(handle, key)) ?? null;
    if (found) starters.push({ key, avatarSlug: found, state: "here" });
    else if (seeded.has(key)) starters.push({ key, avatarSlug: key, state: "here" });
    else if (onTheWay[key]) starters.push({ key, avatarSlug: key, state: "adding" });
  }
  return starters;
}

/** Whether the list should be asked for again: only while someone is on the way. */
export function waitingForStarters(starters: readonly StarterAgent[]): boolean {
  return starters.some((starter) => starter.state === "adding");
}

// The specialists that work in the Mac app (Google Workspace Sam among them:
// he signs in through the person's own Google app).
const welcomeSlugs = new Set(specialistsOfferedIn("local").map(({ slug }) => slug));

/** The Mac welcome lineup, in catalog order, excluding the starters introduced above. */
export function specialistsToOffer<T extends { slug: string }>(
  specialists: readonly T[],
  starters: readonly StarterAgent[],
): T[] {
  const shown = new Set<string>(starters.map((starter) => starter.key));
  return specialists.filter(({ slug }) => welcomeSlugs.has(slug) && !shown.has(slug));
}
