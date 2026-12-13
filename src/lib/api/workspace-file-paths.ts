/**
 * Pure path/scoping helpers for the agent-level workspace file APIs. Kept free
 * of `server-only`/`supabaseAdmin` so they can be unit-tested
 * (workspace-file-access.test.ts). The DB-touching authorization
 * (`resolveWorkspaceAccess`) lives in `./workspace-file-access`, which
 * re-exports everything here.
 *
 * The workspace tree contains PER-MEMBER private files under
 * `users/<segment>/workspace/...`. A scoped member may read the shared
 * `skills`/`reference` trees plus only their own `users/<segment>/`.
 */

/** Shared top-level trees any member of an accessible agent may read fully. */
export const SHARED_TOP_LEVEL = new Set(["skills", "reference"]);

/**
 * Mirrors the runtime's `sanitizeWorkspaceSegment` so we can match the on-disk
 * per-user folder name from an email / userId.
 */
export function sanitizeWorkspaceSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || "anonymous";
}

/**
 * True when two different addresses get the SAME personal folder. The folder
 * name is the address with every character outside `[a-zA-Z0-9._-]` turned
 * into `_`, so `a+b@x.com` and `a_b@x.com` are one folder: each of the two
 * people would read and write the other's files in every agent they both use.
 * An address that would clash with a member's is refused when it is invited.
 */
export function sharesPersonalFolder(emailA: string, emailB: string): boolean {
  const a = emailA.trim();
  const b = emailB.trim();
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return false;
  return sanitizeWorkspaceSegment(a) === sanitizeWorkspaceSegment(b);
}

/**
 * The set of `users/<segment>` directory names that belong to a user. The
 * runtime keys the workspace by `sanitizeWorkspaceSegment(email ?? userId)`, so
 * a user can legitimately own:
 *   - `users/<sanitized-email>` (current), and
 *   - `users/<userId>` / `users/<sanitized-userId>` (legacy, created before the
 *     email was available).
 */
export function ownerWorkspaceSegments(
  userId: string,
  userEmail: string | null,
): Set<string> {
  const segments = new Set<string>();
  if (userEmail && userEmail.trim()) {
    segments.add(sanitizeWorkspaceSegment(userEmail));
  }
  if (userId && userId.trim()) {
    segments.add(userId.trim());
    segments.add(sanitizeWorkspaceSegment(userId));
  }
  return segments;
}

/** Split a raw request path into segments; null when it attempts traversal. */
function normalizeParts(rawPath: string): string[] | null {
  const parts = rawPath
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  if (parts.some((part) => part === "..")) return null;
  return parts;
}

/**
 * How a scoped member's requested LISTING path should be served:
 *   - "deny"         → outside their reach (403).
 *   - "pass"         → a shared tree or within their own `users/<segment>` —
 *                      return the listing unchanged.
 *   - "filter-root"  → the agent root — keep only shared trees + own users dir.
 *   - "filter-users" → the bare `users/` dir — keep only their own segments.
 */
export function classifyListPath(
  subPath: string,
  segments: Set<string>,
): "deny" | "pass" | "filter-root" | "filter-users" {
  const parts = normalizeParts(subPath);
  if (parts === null) return "deny";
  if (parts.length === 0) return "filter-root";
  const [top, second] = parts;
  if (SHARED_TOP_LEVEL.has(top)) return "pass";
  if (top === "users") {
    if (parts.length === 1) return "filter-users";
    if (second && segments.has(second)) return "pass";
    return "deny";
  }
  return "deny";
}

/** For scope="own", may the member READ this exact file path? */
export function canReadFilePath(filePath: string, segments: Set<string>): boolean {
  const parts = normalizeParts(filePath);
  if (parts === null || parts.length === 0) return false;
  const [top, second] = parts;
  if (SHARED_TOP_LEVEL.has(top)) return true;
  return top === "users" && parts.length >= 2 && Boolean(second) && segments.has(second!);
}

/**
 * True when `rawPath` points at the caller's own user workspace
 * (`users/<ownSegment>` or anything beneath it). Rejects parent traversal, the
 * bare `users` root, and the shared trees — used by DELETE, which is stricter
 * than read (a member may only mutate inside their own user dir).
 */
export function pathWithinOwnWorkspace(
  rawPath: string,
  segments: Set<string>,
): boolean {
  const parts = normalizeParts(rawPath);
  if (parts === null) return false;
  // Need at least `users/<segment>` to scope to a user.
  if (parts.length < 2) return false;
  if (parts[0] !== "users") return false;
  return segments.has(parts[1]!);
}

/**
 * Filter a scoped member's directory listing. Generic over the entry shape so
 * the route keeps its own `WorkspaceEntry` type.
 *   - "filter-root":  keep the shared trees as-is; keep `users` but prune its
 *     children to the member's own segments; drop everything else (`.config`…).
 *   - "filter-users": keep only the member's own segment entries.
 */
export function filterOwnListing<T extends { name: string; children?: T[] }>(
  entries: T[],
  mode: "filter-root" | "filter-users",
  segments: Set<string>,
): T[] {
  if (mode === "filter-users") {
    return entries.filter((entry) => segments.has(entry.name));
  }
  return entries.flatMap((entry) => {
    if (SHARED_TOP_LEVEL.has(entry.name)) return [entry];
    if (entry.name === "users") {
      return [
        {
          ...entry,
          children: (entry.children ?? []).filter((child) => segments.has(child.name)),
        },
      ];
    }
    return [];
  });
}
