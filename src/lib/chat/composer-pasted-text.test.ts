import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { history, undo, redo } from "@tiptap/pm/history";
import {
  attachmentToken,
  composerDocument,
  serializeComposerDocument,
} from "./composer-document";
import { restorePastedAttachment } from "./composer-pasted-text";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*" },
    text: { group: "inline" },
    hardBreak: { inline: true, group: "inline" },
    composerAttachment: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { id: {}, filename: {} },
    },
  },
});
const file = { id: "paste-1", filename: "Pasted text.txt" };
const other = { id: "paste-2", filename: file.filename };
const read = (state: EditorState) => serializeComposerDocument(state.doc.toJSON());
const create = (draft: string) =>
  EditorState.create({
    schema,
    doc: schema.nodeFromJSON(composerDocument(draft)),
    plugins: [history()],
  });

test("restoring a paste targets its identity and keeps subsequent edits and other files", () => {
  const original = `before ${attachmentToken(file)} middle ${attachmentToken(other)} after`;
  let state = create(original);
  state = state.apply(state.tr.insertText(" edited", state.doc.content.size - 1));
  const text = "  日本語\n<script>literal</script>\n\n";
  state = state.apply(restorePastedAttachment(state, file.id, text)!);
  const restored = `before ${text} middle ${attachmentToken(other)} after edited`;
  assert.equal(read(state), restored);
  // One undo restores only the file; it must not erase the edit made before restoration.
  assert.equal(
    undo(state, (transaction) => { state = state.apply(transaction); }),
    true,
  );
  assert.equal(read(state), `${original} edited`);
  assert.equal(
    redo(state, (transaction) => { state = state.apply(transaction); }),
    true,
  );
  assert.equal(read(state), restored);
});

test("stale restore actions do nothing after removal, send, or queue", () => {
  for (const draft of ["", "new draft", attachmentToken(other)]) {
    const state = create(draft);
    assert.equal(restorePastedAttachment(state, file.id, "old text"), null);
    assert.equal(read(state), draft);
  }
});

test("copied references restore together without leaving a duplicate attachment to send", () => {
  let state = create(`${attachmentToken(file)} and ${attachmentToken(file)}`);
  state = state.apply(restorePastedAttachment(state, file.id, "pasted")!);
  assert.equal(read(state), "pasted and pasted");
});

test("restored clipboard text cannot manufacture a foreign attachment", () => {
  let state = create(attachmentToken(file));
  state = state.apply(
    restorePastedAttachment(state, file.id, attachmentToken(other))!,
  );
  assert.equal(read(state), "📎 Pasted text.txt");
});
