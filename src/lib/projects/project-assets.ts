// Control-plane mirror of the runtime's Project-asset gates
// (`apps/mastra-runtime/src/projects/store.ts`): the extension allowlist and
// the byte ceiling. Kept server-free so both the proxy routes (reject before
// the runtime hop) and the Assets tab (validate an upload before the network)
// import one definition. The runtime re-checks everything — this mirror only
// buys earlier, cheaper failures — so drift is a UX bug, not a security hole.

/**
 * Extensions the asset surface serves and accepts. What a self-contained
 * report needs — the document plus the styles, scripts, fonts and images it
 * may reference — and deliberately excludes `.md` (Pages have their own
 * routes) and everything executable on our side.
 */
export const PROJECT_ASSET_EXTENSIONS = [
  "html",
  "htm",
  "css",
  "js",
  "mjs",
  "json",
  "csv",
  "svg",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "ico",
  "woff",
  "woff2",
  "ttf",
  "otf",
] as const;

const EXTENSION_SET = new Set<string>(PROJECT_ASSET_EXTENSIONS);

/** Ceiling for one asset upload — matches `MAX_PROJECT_ASSET_BYTES` runtime-side. */
export const MAX_PROJECT_ASSET_BYTES = 10 * 1024 * 1024;

/** True when `path`'s extension is one the asset surface serves. */
export function isProjectAssetPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return path.includes(".") && EXTENSION_SET.has(ext);
}
