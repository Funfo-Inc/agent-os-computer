// Embed lines a Page writer got wrong, caught at write time.
//
// A Page shows a dashboard when a line holds nothing but `[label](html:<path>)`
// (the control plane's `EMBED_LINE` in src/components/projects/page-embeds.ts).
// Two mistakes break that silently — the line just renders as text, or as a
// "missing" card — and an agent never sees the Page it wrote:
//
//   - a space in the target. `EMBED_LINE` stops at whitespace, so
//     `[Progress](html:assets/N2 Progress.html)` is plain text, and no encoding
//     rescues it (`%20` is not decoded to a bundle path). The fix is a filename
//     without spaces; readers see `-`/`_` as spaces anyway.
//   - a file that is not in the bundle (yet). The embed shows as missing.
//
// `project_upsert` returns these as warnings so the agent repairs the line in
// the same turn. Pure apart from the `exists` callback, for the tests. Video
// embeds have their own mistakes, checked at the end of this file.

/** An embed-looking line, permissive on purpose: whitespace allowed in the
 * target so the broken shape is caught, not skipped. */
const HTML_EMBED_ATTEMPT = /^\s*\[([^\]]*)\]\((html:[^)]*)\)\s*$/i;
const HTML_EXTENSION = /\.html?$/i;

export function htmlEmbedWarnings(body: string, exists: (bundlePath: string) => boolean): string[] {
  const warnings: string[] = [];
  let inFence = false;
  body.split("\n").forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = HTML_EMBED_ATTEMPT.exec(line);
    if (!match) return;
    const target = (match[2] ?? "").trim();
    const lineNo = index + 1;
    if (/\s/.test(target)) {
      warnings.push(
        `Line ${lineNo}: the embed target \`${target}\` contains a space, so this line renders as plain text instead of the dashboard. Rename the file without spaces — hyphens show as spaces on screen (\`assets/N2-progress.html\` reads "N2 progress") — and point this line at the new name.`,
      );
      return;
    }
    const path = (target.slice("html:".length).split("#")[0] ?? "").split("?")[0]?.replace(/^\.\//, "") ?? "";
    if (!HTML_EXTENSION.test(path) || path.startsWith("/") || path.split("/").includes("..")) return;
    if (!exists(path)) {
      warnings.push(
        `Line ${lineNo}: \`${path}\` is not in this Project, so the embed shows as missing. Write the file there first, or fix the path (it is relative to the Project, e.g. \`assets/progress.html\`).`,
      );
    }
  });
  return warnings;
}

// ---- Video embeds ----------------------------------------------------------
//
// A Page plays a video when a line holds nothing but
// `[label](video:<drive object id>)` (`parseVideoEmbed` in the control plane's
// page-embeds.ts). The file stays in Drive; the Project holds only the line.
// What goes wrong, each time silently:
//
//   - the target is a path or an address, not a Drive id. An image is embedded
//     by its path in `assets/`, so an agent writes `video:assets/clip.mp4` by
//     analogy. The line renders as a plain link.
//   - the poster is not an image in the Project. The video still plays, but
//     shows its first frame, which is often black.

/** A video-looking line, permissive on purpose so the broken shapes are caught. */
const VIDEO_EMBED_ATTEMPT = /^\s*\[([^\]]*)\]\((video:[^)]*)\)\s*$/i;
const DRIVE_OBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSTER_EXTENSION = /\.(png|jpe?g|gif|webp|avif|svg|ico)$/i;

export function videoEmbedWarnings(body: string, exists: (bundlePath: string) => boolean): string[] {
  const warnings: string[] = [];
  let inFence = false;
  body.split("\n").forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = VIDEO_EMBED_ATTEMPT.exec(line);
    if (!match) return;
    const target = (match[2] ?? "").trim();
    const lineNo = index + 1;
    const [beforeFragment = ""] = target.slice("video:".length).split("#");
    const [rawId = "", ...queryParts] = beforeFragment.split("?");
    const id = rawId.replace(/^drive:/i, "");
    if (/\s/.test(target) || !DRIVE_OBJECT_ID.test(id)) {
      warnings.push(
        `Line ${lineNo}: \`${target}\` does not name a Drive file, so this line renders as a plain link instead of a player. A video is embedded by its Drive id, not a path or an address: \`[label](video:<drive_object_id>)\`. For a file on this agent computer, call \`drive_upload\` and use the \`driveObjectId\` it returns.`,
      );
      return;
    }
    for (const pair of queryParts.join("?").split("&")) {
      const eq = pair.indexOf("=");
      if (eq < 0 || pair.slice(0, eq).trim() !== "poster") continue;
      let poster = pair.slice(eq + 1);
      try {
        poster = decodeURIComponent(poster);
      } catch {
        // a lone `%` in a filename is not an error
      }
      poster = poster.replace(/^\.\//, "");
      const inBundle =
        POSTER_EXTENSION.test(poster) &&
        !/^([a-z][a-z0-9+.-]*:|\/)/i.test(poster) &&
        !poster.split("/").some((segment) => segment === "" || segment === "..");
      if (!inBundle || !exists(poster)) {
        warnings.push(
          `Line ${lineNo}: the poster \`${poster}\` is not an image in this Project, so the video shows its first frame instead. Put the image in the Project (e.g. \`assets/cover.png\`) and name it by that path, or remove \`poster=\`.`,
        );
      }
    }
  });
  return warnings;
}

/** Every embed line in a body that will not render as written. */
export function embedWarnings(body: string, exists: (bundlePath: string) => boolean): string[] {
  return [...htmlEmbedWarnings(body, exists), ...videoEmbedWarnings(body, exists)];
}
