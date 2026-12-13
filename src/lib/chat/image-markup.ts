/**
 * Drawing on a picture in chat ("mark up").
 *
 * A person circles or scribbles on an image and sends it with a note. Three
 * files are involved, and only one of them is an ordinary chat attachment:
 *
 *   - the MARKED-UP COPY: the picture with the marks on it. This is the
 *     attachment the person sees in the composer and the bubble, and the image
 *     a vision model looks at.
 *   - the MARKS: a transparent PNG, exactly the original's size, holding only
 *     the strokes. `gpt_image_generate` takes it as `markupPath`.
 *   - the ORIGINAL: the clean picture, which the edit has to start from. It is
 *     either a file already in the agent's workspace (a generated image) or a
 *     chat attachment.
 *
 * The marks and the original never show as chips and are never sent to the
 * model as images. They reach the agent's tools through a hidden
 * `<image-markup>` block the composer appends to the message (see
 * `slash-command-templates.ts` for how such blocks stay out of the bubble).
 * The chat route reads the drive object ids out of that block and lists the
 * files in the turn's attachment manifest, where a tool finds them by id.
 */

import {
  IMAGE_MARKUP_TAG,
  splitTemplateBlocks,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";

/** Where the clean picture is, in a form the image tool takes as a reference image. */
export type ImageMarkupOriginal =
  | { kind: "attachment"; driveObjectId: string; filename: string }
  | { kind: "workspace"; path: string };

/** Carried by the marked-up copy's attachment until the message is composed. */
export type ImageMarkupRef = {
  marksDriveObjectId: string;
  marksFilename: string;
  original: ImageMarkupOriginal;
};

type MarkedAttachment = { filename: string; markup?: ImageMarkupRef };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A message can't smuggle more tool-only files than this through its blocks. */
export const MAX_IMAGE_MARKUP_FILES = 30;

/** The image tool's reference formats; a GIF or SVG can't be edited from marks. */
const MARKABLE_MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const MARKABLE_MIMES = new Set(Object.values(MARKABLE_MIME_BY_EXTENSION));

export function isMarkableImageMime(mimeType: string | null | undefined): boolean {
  return MARKABLE_MIMES.has((mimeType ?? "").trim().toLowerCase());
}

/** The markable MIME type a path or URL's extension names, or null. */
export function markableMimeFromPath(path: string): string | null {
  const clean = path.split(/[?#]/)[0] ?? "";
  const extension = clean.slice(clean.lastIndexOf(".") + 1).toLowerCase();
  return MARKABLE_MIME_BY_EXTENSION[extension] ?? null;
}

/**
 * Names for the two files a mark-up makes. The copy keeps the original's
 * format when that is JPEG, because a photo re-encoded as PNG is several
 * times the size; everything else becomes PNG.
 */
export function markedUpFilenames(
  filename: string,
  mimeType: string,
): { marked: string; markedMimeType: "image/jpeg" | "image/png"; marks: string } {
  const base = filename.split("/").pop() || "image";
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim() || "image";
  const jpeg = mimeType.trim().toLowerCase() === "image/jpeg";
  return {
    marked: `${stem} (marked up).${jpeg ? "jpg" : "png"}`,
    markedMimeType: jpeg ? "image/jpeg" : "image/png",
    marks: `${stem} (marks).png`,
  };
}

/**
 * A name or path as it may appear inside the block: one line, and nothing
 * that could close the block early or break out of the quotes around it.
 */
function inline(value: string, max: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f<>`"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** The block's text for one marked-up picture. Model-facing, never shown. */
export function imageMarkupDirective(markedFilename: string, ref: ImageMarkupRef): string {
  const original =
    ref.original.kind === "workspace"
      ? `workspace path \`${inline(ref.original.path, 512)}\``
      : `chat attachment "${inline(ref.original.filename, 200)}" (drive_object_id: ${ref.original.driveObjectId})`;
  return [
    `The person drew on a picture to show where they mean. The attached image "${inline(markedFilename, 200)}" is that picture with their marks on it, for you to look at.`,
    "To edit the picture where the marks point, call `gpt_image_generate` with the clean original as the first entry of `referenceImages` and the marks file as `markupPath`, and say in the prompt what the marks mean. Never pass the marked-up copy as a reference image: its marks would end up in the result. Without an image tool, read the marks as pointing at part of the picture.",
    `original: ${original}`,
    `marks: chat attachment "${inline(ref.marksFilename, 200)}" (drive_object_id: ${ref.marksDriveObjectId}), a transparent PNG the same size as the original`,
  ].join("\n");
}

/**
 * The message a send puts on the wire: `message` followed by one
 * `<image-markup>` block per marked-up picture among its attachments.
 */
export function appendImageMarkupDirective(
  message: string,
  attachments: readonly MarkedAttachment[],
): string {
  const blocks = attachments.flatMap((attachment) =>
    attachment.markup
      ? [
          wrapTemplateBlock(
            IMAGE_MARKUP_TAG,
            imageMarkupDirective(attachment.filename, attachment.markup),
          ),
        ]
      : [],
  );
  if (blocks.length === 0) return message;
  return [...(message.length > 0 ? [message] : []), ...blocks].join("\n\n");
}

/**
 * The drive objects a message's `<image-markup>` blocks name: the marks, and
 * the original when it is a chat attachment. The chat route makes these
 * available to the turn's tools without showing them to the model as images.
 * Ids outside a block are ignored, so quoting an id in prose attaches nothing.
 */
export function imageMarkupFileIds(content: string): string[] {
  const ids = new Set<string>();
  for (const part of splitTemplateBlocks(content, [IMAGE_MARKUP_TAG])) {
    if (part.kind !== "template") continue;
    for (const match of part.body.matchAll(/drive_object_id:\s*([0-9a-f-]{36})/gi)) {
      const id = match[1]?.toLowerCase();
      if (id && UUID_RE.test(id)) ids.add(id);
    }
  }
  return [...ids].slice(0, MAX_IMAGE_MARKUP_FILES);
}

/** A queued message restored from browser storage carries what it was sent with. */
export function parseImageMarkupRef(value: unknown): ImageMarkupRef | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const item = value as Record<string, unknown>;
  const original = item.original as Record<string, unknown> | null | undefined;
  if (
    typeof item.marksDriveObjectId !== "string" ||
    !UUID_RE.test(item.marksDriveObjectId) ||
    typeof item.marksFilename !== "string" ||
    typeof original !== "object" ||
    original === null
  ) {
    return undefined;
  }
  if (original.kind === "workspace" && typeof original.path === "string" && original.path) {
    return {
      marksDriveObjectId: item.marksDriveObjectId,
      marksFilename: item.marksFilename,
      original: { kind: "workspace", path: original.path },
    };
  }
  if (
    original.kind === "attachment" &&
    typeof original.driveObjectId === "string" &&
    UUID_RE.test(original.driveObjectId) &&
    typeof original.filename === "string"
  ) {
    return {
      marksDriveObjectId: item.marksDriveObjectId,
      marksFilename: item.marksFilename,
      original: {
        kind: "attachment",
        driveObjectId: original.driveObjectId,
        filename: original.filename,
      },
    };
  }
  return undefined;
}
