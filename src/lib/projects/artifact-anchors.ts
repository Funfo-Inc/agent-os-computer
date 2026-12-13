/**
 * Artifact discussion anchors (docs/plans/artifact-discussion.md).
 *
 * A project artifact — a database table, a page, or an app — hosts its own
 * discussion channel on `project_comments`, addressed by (anchor_kind,
 * anchor_ref). Rows deliberately don't get channels of their own: a record is
 * *referred to* in its table's channel, it isn't one — per-row threads
 * fragment a table's conversation across surfaces nobody revisits (the
 * `table_row` kind stays reserved in the DB CHECK should that change). Pure
 * helpers only, shared by the comments route, the agent-run surface, and the
 * inbox deep links; no I/O here.
 */

export function isHtmlPagePath(path: string): boolean {
  return path.startsWith("pages/") && /\.html?$/i.test(path) && isBundlePath(path) && path.split("/").every(segment => !segment.startsWith("."));
}

export const ARTIFACT_ANCHOR_KINDS = ["table", "page", "app"] as const;

export type ArtifactAnchorKind = (typeof ARTIFACT_ANCHOR_KINDS)[number];

export function isArtifactAnchorKind(value: unknown): value is ArtifactAnchorKind {
  return (
    typeof value === "string" &&
    (ARTIFACT_ANCHOR_KINDS as readonly string[]).includes(value)
  );
}

// The runtime derives table ids by slugifying the title: NFKC-lowercased,
// non-alphanumeric runs collapsed to hyphens — but UNICODE alphanumerics
// (`[^\p{L}\p{N}]`), so a Japanese or Chinese title mints an id like
// `入金報告`. Validation must accept the same alphabet or every non-ASCII
// table's channel 400s. ≤64 chars at mint plus a base36 collision suffix;
// 80 here leaves headroom.
const TABLE_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}-]{0,79}$/u;

const MAX_BUNDLE_PATH_LENGTH = 400;

/** A relative bundle path with clean segments — what the runtime store accepts. */
function isBundlePath(ref: string): boolean {
  if (!ref || ref.length > MAX_BUNDLE_PATH_LENGTH) return false;
  if (ref.startsWith("/") || ref.includes("\\") || ref.includes("\0")) return false;
  return ref
    .split("/")
    .every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

/**
 * Whether `ref` is a plausible anchor for `kind`. Existence isn't checked —
 * artifacts live on the runtime volume and a round-trip per comment isn't
 * worth it; a bogus ref just creates a channel nothing renders, behind the
 * same project-access gate as every other comment.
 */
export function validArtifactAnchorRef(kind: ArtifactAnchorKind, ref: string): boolean {
  switch (kind) {
    case "table":
      return TABLE_ID_RE.test(ref);
    case "page":
      return isBundlePath(ref) && (ref.toLowerCase().endsWith(".md") || isHtmlPagePath(ref));
    case "app":
      return isBundlePath(ref) && !ref.toLowerCase().endsWith(".md");
  }
}

/**
 * Single filterable identity for run metadata: `metadata->project_artifact->>
 * anchor_key` finds a channel's runs without needing two JSON filters.
 */
export function artifactAnchorKey(kind: ArtifactAnchorKind, ref: string): string {
  return `${kind}:${ref}`;
}

/**
 * The project-shell path (after `/{ws}/projects/{id}/`) that shows the anchor's
 * artifact — where an inbox notification about the channel should land. The
 * `~` prefix is `DB_TABLE_PATH_PREFIX` in `project-paths.ts`.
 */
export function artifactShellPath(kind: ArtifactAnchorKind, ref: string): string {
  switch (kind) {
    case "table":
      return `tables/~${ref}`;
    case "page":
      return `pages/${ref}`;
    case "app":
      return `dashboards/${ref}`;
  }
}

/** A human-usable fallback label when a channel has no stored one: the path's
 * basename for pages/dashboards, the ref itself for tables. */
export function artifactFallbackLabel(kind: ArtifactAnchorKind, ref: string): string {
  if (kind === "page" || kind === "app") {
    const base = ref.split("/").pop() ?? ref;
    return kind === "page" ? base.replace(/\.(md|html?)$/i, "") : base;
  }
  return ref;
}
