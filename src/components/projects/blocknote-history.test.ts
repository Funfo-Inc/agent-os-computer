import assert from "node:assert/strict";
import { test } from "node:test";

import type { BlockNoteEditor, PartialBlock } from "@blocknote/core";

import { historyState, loadBlocksWithoutHistory } from "./blocknote-history";

/**
 * These pin OUR half of undo/redo. The other half — that ProseMirror's history
 * plugin actually skips a transaction carrying `addToHistory: false` — is
 * library behaviour, and checking it needs a mounted ProseMirror view (a
 * headless BlockNote editor never records history at all, so it would pass
 * vacuously). It was verified once in a jsdom harness against @blocknote/core
 * 0.51.4: with the meta, one undo after an edit returns the loaded content and
 * stops; without it, that same undo replaced the whole document with an empty
 * paragraph.
 */

const BLOCKS = [{ type: "paragraph", content: "hello" }] as PartialBlock[];

/** Records what the helper does to the transaction it is handed. */
function fakeEditor(overrides: Partial<Record<string, unknown>> = {}) {
  const meta: Record<string, unknown> = {};
  const calls: string[] = [];
  const editor = {
    document: [],
    transact(callback: (tr: { setMeta: (k: string, v: unknown) => void }) => void) {
      calls.push("transact:begin");
      callback({
        setMeta: (key, value) => {
          meta[key] = value;
          calls.push(`setMeta:${key}=${String(value)}`);
        },
      });
      calls.push("transact:end");
    },
    replaceBlocks() {
      calls.push("replaceBlocks");
    },
    ...overrides,
  };
  return { editor: editor as unknown as BlockNoteEditor, meta, calls };
}

test("the content load is marked not-undoable", () => {
  const { editor, meta } = fakeEditor();
  loadBlocksWithoutHistory(editor, BLOCKS);
  assert.equal(meta.addToHistory, false);
});

test("the load happens INSIDE the transaction it marked", () => {
  // The meta only covers the transaction the write rides on. Marking one
  // transaction and replacing blocks on the next would typecheck, read fine,
  // and put the load straight back into the undo stack.
  const { editor, calls } = fakeEditor();
  loadBlocksWithoutHistory(editor, BLOCKS);
  assert.deepEqual(calls, [
    "transact:begin",
    "setMeta:addToHistory=false",
    "replaceBlocks",
    "transact:end",
  ]);
});

test("undo/redo availability comes from the history extension's own commands", () => {
  // A disabled button and a dead keystroke must always agree, so this asks the
  // same commands editor.undo() dispatches rather than tracking a count.
  const undoCommand = () => true;
  const redoCommand = () => true;
  const asked: unknown[] = [];
  const { editor } = fakeEditor({
    getExtension: (key: unknown) => (key === "history" ? { undoCommand, redoCommand } : undefined),
    canExec: (command: unknown) => {
      asked.push(command);
      return command === undoCommand;
    },
  });
  assert.deepEqual(historyState(editor), { canUndo: true, canRedo: false });
  assert.deepEqual(asked, [undoCommand, redoCommand]);
});

test("no history extension reports nothing to undo instead of throwing", () => {
  // Collaborative editing swaps the plugin for yUndo. We don't run it, but a
  // toolbar that crashes the page editor is a worse answer than a dim button.
  const { editor } = fakeEditor({ getExtension: () => undefined });
  assert.deepEqual(historyState(editor), { canUndo: false, canRedo: false });
});
