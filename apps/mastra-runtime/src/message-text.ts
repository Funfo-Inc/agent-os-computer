// Editing an inbound channel message's text so the agent actually sees it.
//
// Core (≥1.75) builds the user turn from the message's markdown AST —
// `stringifyMarkdown(message.formatted)` — and reads `message.text` only when
// there is no AST (`messageText` in @mastra/core's agent bundle). Every
// runtime step that rewrote only `text` (the Lark/Slack/Teams/Discord/LINE
// attachment notes, the Lark group-context block) was silently dropped from
// the turn after the 1.36 → 1.75 upgrade (#883): from 2026-10-13 the agent
// got the raw `<file key="…"/>` tag instead of "file received and saved to
// workspace path: …", and fetched the file itself — which fails whenever its
// lark-cli app is not the bot that received the message.
//
// So edits go through here and land in both. What we add is inserted as an
// `html` node: mdast's serializer emits those verbatim, where a `text` node
// would come back escaped (`lark-inbound/om\_x/\_\_Leads.csv`) and break the
// very paths the notes hand the agent.

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[] };

export type EditableMessage = { text: string; formatted?: unknown };

function verbatim(value: string): MarkdownNode {
  return { type: "html", value };
}

/** The message's AST root when it has one we can edit in place. */
function rootOf(message: EditableMessage): { type: string; children: MarkdownNode[] } | null {
  const formatted = message.formatted as MarkdownNode | null | undefined;
  if (!formatted || typeof formatted !== "object" || !Array.isArray(formatted.children)) return null;
  return formatted as { type: string; children: MarkdownNode[] };
}

/**
 * Replace the whole text. The AST becomes the new text verbatim — right for
 * platforms whose `text` IS the markdown source (Lark), which is the only
 * place a whole-text rewrite happens.
 */
export function setMessageText(message: EditableMessage, text: string): void {
  message.text = text;
  if (rootOf(message)) message.formatted = { type: "root", children: [verbatim(text)] };
}

/** Add a note after the message, on its own line. Keeps the original AST (links and all). */
export function appendToMessage(message: EditableMessage, note: string): void {
  message.text = message.text ? `${message.text}\n${note}` : note;
  rootOf(message)?.children.push(verbatim(note));
}

/** Put a block before the message, separated by a blank line. Keeps the original AST. */
export function prependToMessage(message: EditableMessage, block: string): void {
  message.text = message.text ? `${block}\n\n${message.text}` : block;
  rootOf(message)?.children.unshift(verbatim(block));
}
