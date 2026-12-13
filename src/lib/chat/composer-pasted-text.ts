import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import { composerInlineContent, composerMessageText } from "./composer-document";

/** Replace live references in place, never a saved selection or an entire stale draft. */
export function restorePastedAttachment(
  state: EditorState,
  id: string,
  text: string,
) {
  const positions: number[] = [];
  state.doc.descendants((node, position) => {
    if (node.type.name === "composerAttachment" && node.attrs.id === id)
      positions.push(position);
  });
  // A removed, sent, or queued file must never be resurrected by an old toast.
  if (!positions.length) return null;
  const content = composerInlineContent(composerMessageText(text)).map((node) =>
    state.schema.nodeFromJSON(node),
  );
  const transaction = closeHistory(state.tr);
  for (const position of positions.reverse())
    transaction.replaceWith(position, position + 1, content);
  return transaction.scrollIntoView();
}
