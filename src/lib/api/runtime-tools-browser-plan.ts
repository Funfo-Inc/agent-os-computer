/**
 * The compute-plan rules for the Browser integration, kept free of
 * `server-only` so they can be unit-tested without a runtime or a database
 * (same reason as `workspace-skills-index.ts`). The side-effecting half — the
 * cloud host resize and the Supabase write — lives in `runtime-tools-browser.ts`.
 *
 * Background: installing Browser may move the workspace to a bigger compute
 * plan, because Chromium wants more headroom than the default box. That upgrade
 * is OPT-IN: it doubles the monthly bill and restarts the container, so it is
 * the owner's decision, presented at install time and changeable afterwards in
 * Settings → Runtime. Declining costs headroom, not the feature — the browser
 * bits are baked into the image and work on any plan.
 */

/** Provenance recorded when the install moved the plan, or absent when it didn't. */
export type BrowserPlanBump = { from?: unknown; to?: unknown } | null | undefined;

export type BrowserUninstallPlanAction =
  | { action: "none" }
  | { action: "clear" }
  | { action: "restore"; plan: string };

/**
 * What uninstall owes the tenant, decided purely from the recorded provenance.
 *
 *  - `none`    — this integration never moved the plan (or the record is
 *                incomplete). Leave the box exactly as it is.
 *  - `restore` — we moved it and it is still where we left it: put it back.
 *  - `clear`   — we moved it, but the owner has since chosen a different plan.
 *                Their choice wins; only drop our stale claim, and without a
 *                resize (a cloud host plan change is a Recreate).
 *
 * This replaced "always reset to the default plan", which silently shrank any
 * workspace that had sized its own box and then removed Browser.
 */
export function browserUninstallPlanAction(metadata: {
  deploymentPlan?: unknown;
  browserPlanBump?: BrowserPlanBump;
}): BrowserUninstallPlanAction {
  const bump = metadata.browserPlanBump;
  const from = typeof bump?.from === "string" ? bump.from : null;
  const to = typeof bump?.to === "string" ? bump.to : null;
  if (!from || !to) return { action: "none" };
  const current =
    typeof metadata.deploymentPlan === "string" ? metadata.deploymentPlan : null;
  if (current !== to) return { action: "clear" };
  return { action: "restore", plan: from };
}
