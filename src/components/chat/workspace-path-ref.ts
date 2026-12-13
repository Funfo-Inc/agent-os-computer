/**
 * Pure path heuristics behind the chat's workspace file chips. Kept out of
 * `workspace-file-ref-context.tsx` (a client component that pulls in the
 * preview modal) so they can be unit-tested under `node --test`.
 */

// Prefixes that identify "workspace-style" paths the agent might emit.
// Anything not starting with one of these is *not* turned into a chip,
// even if it looks vaguely path-like — this keeps random inline code
// snippets (e.g. `process.env.X`) from being mis-detected as files.
const WORKSPACE_PREFIXES = [
  "outputs/",
  "attachments/",
  "skills/",
  "users/",
  "agents/",
  // Project citations: agents emit `projects/<projectId>/<okfPath>` when they
  // answer from a Project page/row. These resolve to the Projects surface, not
  // the generic file preview modal (projects-ui.md §3.9).
  "projects/",
];

/**
 * Workspace *directory* shapes the agent sometimes names inline. These
 * are folders, never files, so we must not promote them into a file
 * card — even when their trailing segment carries dots that masquerade
 * as a file extension.
 *
 * The canonical offender is the per-user account root
 * `users/<account>`, whose segment is a sanitized email (e.g.
 * `ada.lovelace@example.com` → `ada.lovelace_example.com`). The `.com` TLD
 * otherwise reads as a "COM file", so the trailing-slash guard in
 * `looksLikeWorkspacePath` misses it and we end up with a card whose
 * preview action 404s against a directory. The workspace dir and the
 * per-thread dir beneath it have the same problem, so we cover all
 * three known levels.
 */
function looksLikeWorkspaceDirectory(path: string): boolean {
  const segments = path.split("/").filter(Boolean);
  if (segments[0] !== "users") return false;
  // users/<account>                        → account root
  // users/<account>/workspace              → workspace root
  // users/<account>/workspace/<threadId>   → per-thread root
  if (segments.length === 2) return true;
  if (segments.length === 3 && segments[2] === "workspace") return true;
  if (segments.length === 4 && segments[2] === "workspace") return true;
  return false;
}

/**
 * Spaces are legal in the file names agents write (`September 2026 Lead
 * Source Visualization.html`), but a spaced code span is also what a shell
 * command or a phrase looks like. Accept one only when it still reads as a
 * single file path: plain spaces (no tabs), no shell syntax or `--flag`, no
 * segment padded with a space, and a leaf that ends in a file extension.
 */
function looksLikeSpacedFilePath(raw: string): boolean {
  if (/[^\S ]/.test(raw)) return false;
  if (/[<>|&;$`*\\]/.test(raw)) return false;
  if (/(^| )--?[a-z]/i.test(raw)) return false;
  const segments = raw.split("/");
  if (segments.some((segment) => segment !== segment.trim())) return false;
  return /\.[a-z0-9]{1,10}$/i.test(segments[segments.length - 1] ?? "");
}

/**
 * Heuristic: does `raw` look like a workspace path? We're deliberately
 * strict here because the markdown override will dispatch every inline
 * `<code>` text through this — we'd rather miss a file reference than
 * accidentally chipify a code snippet.
 */
export function looksLikeWorkspacePath(raw: string): boolean {
  if (!raw) return false;
  if (raw.length > 512) return false;
  if (/[\r\n]/.test(raw)) return false;
  // Disallow absolute paths, URLs, parent traversal.
  if (raw.startsWith("/") || raw.startsWith("http://") || raw.startsWith("https://")) return false;
  if (raw.includes("..")) return false;
  // Whitespace only as part of a file name — see `looksLikeSpacedFilePath`.
  if (/\s/.test(raw) && !looksLikeSpacedFilePath(raw)) return false;
  // Must look like a path: at least one slash and a file-like leaf.
  if (!raw.includes("/")) return false;
  // Trailing slash signals a folder reference (e.g. `reference/`). The
  // preview modal only renders files, not directories, so we fall back
  // to plain `<code>` rendering. Without this check we'd promote
  // every mid-prose folder mention into a card with a (wrong) file
  // icon, which both looks bad and lies about the path's nature.
  if (raw.endsWith("/")) return false;
  // Known directory shapes (account / workspace / thread roots) read like
  // files when their leaf carries dots — e.g. `users/<sanitized-email>`.
  // Treat them as folders so they fall back to plain `<code>`.
  if (looksLikeWorkspaceDirectory(raw)) return false;
  return WORKSPACE_PREFIXES.some((p) => raw.startsWith(p));
}
