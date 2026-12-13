"use client";

/**
 * Saving an agent's mark as an image file.
 *
 * The mark is not a stored asset: `AgentAvatar` derives silhouette, gradient,
 * eyes and initial from the slug and renders them as inline SVG (`blob.ts`),
 * so there is nothing behind it for the browser's own "Save image as…" to
 * grab — the menu item this module backs is the only way out. Exporting
 * serializes the node already on screen, so what lands in Downloads is the
 * mark the user was looking at, layer for layer, rather than a second
 * rendering free to drift from it.
 *
 * `lib/agents/avatar-png.ts` is the OTHER rasterizer — server-side, for the
 * bot icons Slack and Teams fetch. It draws its glyphs as analytic geometry
 * and so can only render the brand badge, never an agent's initial in an
 * arbitrary script. That is exactly why this export runs in the browser,
 * where there is a font engine.
 */

export type MarkFormat = "svg" | "png";

/**
 * Rasterized edge for the PNG. The mark is vector, so this is a choice rather
 * than a limit: big enough to drop into a slide or a profile field without
 * looking soft, small enough to stay a quick download.
 */
export const MARK_PNG_SIZE = 1024;

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * A filename for the saved mark. The slug is preferred over the name because
 * it is ASCII by construction — a Japanese display name sanitizes down to
 * nothing, and `新人オンボーディングコーチ.png` is the kind of filename that
 * survives the browser but not the next tool it is handed to.
 */
export function markFileName(
  input: { slug?: string | null; name?: string | null },
  format: MarkFormat,
): string {
  const base = slugify(input.slug) || slugify(input.name) || "agent";
  return `${base}-mark.${format}`;
}

function slugify(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/^@/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60);
}

/**
 * The on-screen mark as a standalone SVG document.
 *
 * Attributes are edited on a clone rather than on serialized text: the mark
 * carries a `<title>` holding the agent's name, which can contain anything,
 * and string surgery on a tag is only ever one unescaped character from being
 * wrong.
 */
function standaloneMarkSvg(source: SVGSVGElement, size: number): string {
  const clone = source.cloneNode(true) as SVGSVGElement;
  // Tailwind utilities mean nothing once the file leaves the app, and a
  // `size-full` left behind is actively wrong with no CSS to resolve it.
  clone.removeAttribute("class");
  clone.setAttribute("xmlns", SVG_NS);
  // Firefox will not rasterize an SVG image with no intrinsic size, and a file
  // that opens at a sensible size is friendlier in every other viewer too.
  clone.setAttribute("width", String(size));
  clone.setAttribute("height", String(size));
  return new XMLSerializer().serializeToString(clone);
}

/**
 * Rasterize an SVG document through an `<img>` and a canvas.
 *
 * Text survives this — the mark asks for `system-ui`, which resolves against
 * locally installed fonts, and an SVG loaded as an image is allowed those. It
 * is only *network* fetches (a webfont, a remote image) that the load blocks,
 * and the mark makes none.
 */
async function rasterize(
  svgText: string,
  size: number,
  background: string | null,
): Promise<Blob> {
  const url = URL.createObjectURL(
    new Blob([svgText], { type: "image/svg+xml;charset=utf-8" }),
  );
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("the mark could not be rendered"));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("this browser has no 2d canvas");
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.drawImage(image, 0, 0, size, size);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("no PNG was produced"))),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked a tick later, not inline: Safari abandons the download if the
  // object URL is released in the same task that clicked it.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Save the given rendered mark as a file. The PNG keeps a transparent
 * background — an avatar is dropped onto someone else's surface far more often
 * than it is used on white, and a background can be added later while a baked
 * one cannot be removed.
 */
export async function saveAgentMark(
  svg: SVGSVGElement,
  input: { slug?: string | null; name?: string | null },
  format: MarkFormat,
): Promise<void> {
  const markup = standaloneMarkSvg(svg, MARK_PNG_SIZE);
  const filename = markFileName(input, format);
  if (format === "svg") {
    triggerDownload(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }), filename);
    return;
  }
  triggerDownload(await rasterize(markup, MARK_PNG_SIZE, null), filename);
}
