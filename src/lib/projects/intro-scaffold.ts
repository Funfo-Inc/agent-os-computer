import { INTRO_PAGE_PATH, introPageSeed } from "@/lib/projects/intro-page";

/**
 * The slice of `tenantRuntimeFetch` the scaffold needs. Passed in (rather than
 * imported) so this module stays free of server-only imports and the write
 * can be exercised under `node --test`.
 */
export type IntroScaffoldFetch = (
  tenantId: string,
  path: string,
  init: { method: "PUT"; body: string; passive: boolean },
) => Promise<{ response: Response }>;

export type IntroScaffoldResult =
  | { status: "created"; path: typeof INTRO_PAGE_PATH }
  | { status: "exists"; path: typeof INTRO_PAGE_PATH }
  | { status: "failed"; path: typeof INTRO_PAGE_PATH; reason: string };

/**
 * Write a Project's intro (`pages/intro.md`) right after `project_manage`.
 *
 * The Overview tab renders this one Page and nothing else creates it. The
 * creating agent cannot write it in the turn that created the Project: its
 * tool set was fixed when that turn started, the Project's `project_upsert`
 * only attaches on the next turn, and nothing guarantees a next turn (the
 * operator usually opens the new Project in the UI instead) — so agent-created
 * Projects used to land on the empty Overview state. Writing it here, in the
 * same call, makes the intro deterministic.
 *
 * The content is the agent's own `intro` when `project_manage` carried one —
 * the agent knows what the Project is for at the moment it creates it, so
 * that is the real intro, not a placeholder. Without one (an older image, or
 * an agent that omitted it) the page falls back to the same seed the
 * Overview's "Write the intro" button makes (`introPageSeed`): the name as
 * title, the description as body, for the agent to replace later.
 *
 * Create-only write (`expected_hash: null`): a 409 means someone beat us to
 * it, which is fine. Best-effort — a failure here must never fail the Project
 * creation it follows, so it reports instead of throwing.
 */
export async function scaffoldProjectIntro(
  input: {
    tenantId: string;
    projectId: string;
    name: string;
    description: string | null;
    /** The agent's own intro (markdown); blank or absent → the seed. */
    intro?: string | null;
    /** Who the Project's change history credits for the page. */
    actor: string;
    actorKind: "user" | "agent";
  },
  fetchImpl: IntroScaffoldFetch,
): Promise<IntroScaffoldResult> {
  const seed = introPageSeed({ name: input.name, description: input.description });
  const intro = input.intro?.trim() ?? "";
  try {
    const { response } = await fetchImpl(
      input.tenantId,
      `/v1/projects/${encodeURIComponent(input.projectId)}/pages/${INTRO_PAGE_PATH}`,
      {
        method: "PUT",
        body: JSON.stringify({
          // The frontmatter title stays the Project's name either way: it is
          // the page's label in lists and search, not the intro's heading.
          frontmatter: { type: "Page", title: seed.title },
          body: intro || seed.body,
          expected_hash: null,
          actor: input.actor,
          actor_kind: input.actorKind,
        }),
        // A write from inside the creating agent's turn: the runtime is awake,
        // and a synthetic "asleep" answer would silently skip the page.
        passive: false,
      },
    );
    if (response.ok) return { status: "created", path: INTRO_PAGE_PATH };
    if (response.status === 409) return { status: "exists", path: INTRO_PAGE_PATH };
    const text = await response.text().catch(() => "");
    return {
      status: "failed",
      path: INTRO_PAGE_PATH,
      reason: `${response.status} ${text.slice(0, 200)}`.trim(),
    };
  } catch (error) {
    return {
      status: "failed",
      path: INTRO_PAGE_PATH,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
