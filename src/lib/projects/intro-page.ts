/**
 * Well-known bundle path of a project's intro page — the document the
 * Overview tab renders as the project's landing surface. Deliberately a
 * regular Page under `pages/` (not a reserved file like `index.md`): it is
 * searchable, citable, and agent-editable through the normal knowledge
 * machinery, and it also shows up in the Pages list, README-style.
 *
 * Shared by the Overview tab, the Pages list and the project hooks, so they
 * all agree on where "the intro" lives.
 */
export const INTRO_PAGE_PATH = "pages/intro.md";

/**
 * The starter content of a Project's intro page, derived from the Project's
 * own name and description. Shared by the Overview tab's "Write the intro"
 * button (client) and the `project_manage` scaffold (server,
 * `intro-scaffold.ts`), so a Project introduced by either path starts from the
 * same page: the name as its title and the one-line description as its body,
 * until someone (usually the agent that created it) writes the real intro.
 */
export function introPageSeed(input: {
  name: string | null | undefined;
  description: string | null | undefined;
}): { title: string; body: string } {
  return { title: input.name ?? "", body: input.description ?? "" };
}
