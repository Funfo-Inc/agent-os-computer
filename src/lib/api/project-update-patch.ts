/**
 * The fields an agent may change on a Project through `project_manage` with
 * `action: "update"`, parsed from the runtime callback's body
 * (`POST /api/runtime/projects/update`). The same fields and length limits as
 * the Settings page's General section (`PATCH /api/projects/:id`).
 *
 * Only the fields present change; null or absent means "leave it". A blank
 * string is refused rather than read as "clear": the tool never sends one (it
 * reads blank as "leave it"), so one arriving here is a caller bug, and
 * clearing a description stays something people do in Settings.
 */

export type ProjectUpdatePatch = {
  name?: string;
  description?: string;
  icon?: string;
};

const FIELDS = [
  ["name", 80],
  ["description", 1_000],
  ["icon", 16],
] as const;

export function projectUpdatePatch(
  body: Record<string, unknown> | null | undefined,
): { ok: true; patch: ProjectUpdatePatch } | { ok: false; error: string } {
  const patch: ProjectUpdatePatch = {};
  for (const [field, max] of FIELDS) {
    const raw = body?.[field];
    if (raw === undefined || raw === null) continue;
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) return { ok: false, error: `${field} cannot be empty` };
    patch[field] = value.slice(0, max);
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "pass at least one of name, description, or icon" };
  }
  return { ok: true, patch };
}
