/**
 * The three inline marks legal copy uses (legal-copy.ts): `[label](href)`,
 * `**bold**` and `{slot}`. Anything else, including a bracketed placeholder
 * such as `[BACKUP PERIOD]` with no `(href)` after it, stays plain text.
 */
export type LegalInlineToken =
  | { kind: "text"; text: string }
  | { kind: "link"; label: string; href: string }
  | { kind: "bold"; text: string }
  | { kind: "slot"; name: string };

const INLINE_MARK = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\{(\w+)\}/g;

export function tokenizeLegalInline(source: string): LegalInlineToken[] {
  const tokens: LegalInlineToken[] = [];
  let last = 0;
  for (const match of source.matchAll(INLINE_MARK)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push({ kind: "text", text: source.slice(last, index) });
    const [, label, href, bold, slot] = match;
    if (label !== undefined && href !== undefined) tokens.push({ kind: "link", label, href });
    else if (bold !== undefined) tokens.push({ kind: "bold", text: bold });
    else if (slot !== undefined) tokens.push({ kind: "slot", name: slot });
    last = index + match[0].length;
  }
  if (last < source.length) tokens.push({ kind: "text", text: source.slice(last) });
  return tokens;
}
