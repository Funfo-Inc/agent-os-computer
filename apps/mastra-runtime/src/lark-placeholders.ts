// How Lark message resources appear in adapter-normalized text — shared by the
// attachment hydrator (lark-attachments.ts, which owns the download) and the
// group-context renderer (lark-group-thread.ts, which only needs to spot them).
// Pure string work, so the group module stays free of the hydrator's imports.

// Lark message-resource keys as they appear in normalized markdown.
const RESOURCE_KEY_RE = /\b(?:img|file)_v\d+_[A-Za-z0-9_-]+\b/g;
// A shared folder: its key is not downloadable as a message resource.
const FOLDER_TAG_RE = /<folder(?:\s+[a-z_]+="[^"]*")*\s*\/>/g;

/** The downloadable resource keys in a message's text, in order, deduped. */
export function resourceKeys(text: string): string[] {
  return [...new Set(text.replace(FOLDER_TAG_RE, "").match(RESOURCE_KEY_RE) ?? [])];
}

/**
 * The placeholder wrapping a resource key, as the SDK renders it: a markdown
 * span for images (`![image](img_…)`, label in group 1) and a self-closing tag
 * for everything else (`<file key="file_…" name="a.pdf"/>`, `<audio …/>`,
 * `<video …/>`). Swapping only the key inside a tag once left the note spliced
 * into the attribute (`<file key="[attached: …]" name="…"/>`), so the whole
 * tag goes. Attribute values only have `"` escaped — a `>` in a file name is
 * legal, which is why attributes are matched as `name="…"` pairs.
 */
export function placeholderSpan(key: string): RegExp {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const attr = `\\s+[a-z_]+="[^"]*"`;
  return new RegExp(
    `!?\\[([^\\]]*)\\]\\(\\s*${escaped}\\s*\\)` +
      `|<(?:file|audio|video|media|sticker)(?:${attr})*?\\s+key="${escaped}"(?:${attr})*\\s*/>`,
  );
}

/** The display name a placeholder carries: the markdown label or `name="…"`. */
export function placeholderName(span: RegExpExecArray): string | undefined {
  if (span[1] !== undefined) return span[1].trim();
  const name = /\sname="([^"]*)"/.exec(span[0])?.[1];
  return name?.replace(/&quot;/g, '"').trim();
}
