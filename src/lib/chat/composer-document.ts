import type { JSONContent } from "@tiptap/core";
import {
  formatMention,
  splitMentionSegments,
  type ParsedMention,
} from "@/lib/projects/mentions";

/** Draft-only tokens. IDs identify files even when two uploads have the same name.
 * They never reach the model: composerMessageText unwraps them at send time. */
const referencePattern = /\uE000([\w:-]+):([^\uE000\uE001]*)\uE001/g;

export type ComposerFileReference = { id: string; filename: string };
export type ComposerSegment =
  | { kind: "text"; text: string }
  | (ComposerFileReference & { kind: "attachment" });

export function attachmentToken({
  id,
  filename,
}: ComposerFileReference): string {
  return `\uE000${id}:${encodeURIComponent(filename)}\uE001`;
}

export function composerSegments(value: string): ComposerSegment[] {
  const result: ComposerSegment[] = [];
  let end = 0;
  for (const match of value.matchAll(referencePattern)) {
    let filename: string;
    try {
      filename = decodeURIComponent(match[2]);
    } catch {
      continue;
    }
    if (match.index > end)
      result.push({ kind: "text", text: value.slice(end, match.index) });
    result.push({ kind: "attachment", id: match[1], filename });
    end = match.index + match[0].length;
  }
  if (end < value.length) result.push({ kind: "text", text: value.slice(end) });
  return result;
}

export function composerAttachmentIds(value: string): Set<string> {
  return new Set(
    composerSegments(value).flatMap((part) =>
      part.kind === "attachment" ? [part.id] : [],
    ),
  );
}

export function composerMessageText(value: string): string {
  return composerSegments(value)
    .map((part) => (part.kind === "text" ? part.text : `📎 ${part.filename}`))
    .join("");
}

/** Only files still held by this composer can be restored from its clipboard. */
export function composerClipboardText(
  value: string,
  files: readonly ComposerFileReference[],
): string {
  const known = new Map(files.map((file) => [file.id, file]));
  return composerSegments(value)
    .map((part) => {
      if (part.kind === "text") return part.text;
      const file = known.get(part.id);
      return file ? attachmentToken(file) : `📎 ${part.filename}`;
    })
    .join("");
}

export function removeAttachmentTokens(value: string, id: string): string {
  return composerSegments(value)
    .map((part) =>
      part.kind === "text"
        ? part.text
        : part.id === id
          ? ""
          : attachmentToken(part),
    )
    .join("");
}

export function composerInlineContent(
  value: string,
  discussion = false,
): JSONContent[] {
  return composerSegments(value).flatMap((part): JSONContent[] => {
    if (part.kind === "attachment")
      return [
        {
          type: "composerAttachment",
          attrs: { id: part.id, filename: part.filename },
        },
      ];
    if (discussion)
      return splitMentionSegments(part.text).flatMap(
        (segment): JSONContent[] =>
          segment.type === "mention"
            ? [{ type: "discussionMention", attrs: segment.mention }]
            : composerInlineContent(segment.value),
      );
    return part.text
      .split("\n")
      .flatMap((line, index) => [
        ...(index > 0 ? [{ type: "hardBreak" }] : []),
        ...(line ? [{ type: "text", text: line }] : []),
      ]);
  });
}

export function composerDocument(
  value: string,
  discussion = false,
): JSONContent {
  return {
    type: "doc",
    content: [
      { type: "paragraph", content: composerInlineContent(value, discussion) },
    ],
  };
}

export function serializeComposerDocument(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "composerReference") return String(node.attrs?.token ?? "");
  if (node.type === "discussionMention")
    return formatMention(node.attrs as ParsedMention);
  if (node.type === "composerAttachment")
    return attachmentToken({
      id: String(node.attrs?.id),
      filename: String(node.attrs?.filename),
    });
  return (node.content ?? [])
    .map(serializeComposerDocument)
    .join(node.type === "doc" ? "\n" : "");
}
