import type { BlockNoteEditor, BlockSchema, HistoryExtension, PartialBlock } from "@blocknote/core";

/**
 * Undo/redo plumbing for the page body editor (projects-ui.md §3.4).
 *
 * BlockNote already binds `Mod-z` / `Shift-Mod-z` / `Mod-y` to ProseMirror's
 * history plugin, so the keyboard has always worked. What was missing is the
 * two things around it: keeping the mount-time content load *out* of that
 * history, and reporting whether there is anything to undo so the toolbar can
 * disable its buttons.
 *
 * Lives apart from `blocknote-body-editor.tsx` because that file imports
 * BlockNote's stylesheet, which the node test runner cannot parse. Everything
 * from @blocknote/core is imported as a TYPE for the same reason: the package's
 * CJS build throws on require, so a value import here would take the tests with
 * it.
 */

/** What the toolbar needs to know to render its two buttons. */
export type HistoryState = { canUndo: boolean; canRedo: boolean };

export const NO_HISTORY: HistoryState = { canUndo: false, canRedo: false };

/**
 * Load the page's stored content without recording an undo step.
 *
 * Opening a page is not an edit the reader made, so it must not sit at the
 * bottom of the undo stack. When it did, one Cmd+Z past your own edits replaced
 * the whole document with an empty paragraph — and because that reads as a
 * change like any other, the 1.5s autosave then wrote the blank page to disk.
 *
 * ProseMirror's history plugin skips any transaction carrying `addToHistory:
 * false`, and BlockNote's `transact` hands a nested call the same transaction
 * the callback is holding — so setting the meta around `replaceBlocks` marks
 * the load itself.
 */
export function loadBlocksWithoutHistory<B extends BlockSchema>(
  editor: BlockNoteEditor<B>,
  blocks: PartialBlock<B>[],
): void {
  editor.transact((tr) => {
    tr.setMeta("addToHistory", false);
    editor.replaceBlocks(editor.document, blocks);
  });
}

/**
 * Whether undo/redo currently have anything to do.
 *
 * Asks the same commands BlockNote's own `editor.undo()` dispatches, so a
 * disabled button and a dead keystroke always agree. Collaborative editing
 * would swap the plugin for `yUndo` — we don't run it, and an absent extension
 * reports "nothing to undo" rather than throwing.
 */
export function historyState<B extends BlockSchema>(editor: BlockNoteEditor<B>): HistoryState {
  // `"history"` is the key BlockNote's own `editor.undo()` looks up, so this
  // cannot drift from what the keystrokes dispatch; the type query keeps the
  // command shape checked without a runtime import.
  const history = editor.getExtension<typeof HistoryExtension>("history");
  if (!history) return NO_HISTORY;
  return {
    canUndo: editor.canExec(history.undoCommand),
    canRedo: editor.canExec(history.redoCommand),
  };
}
