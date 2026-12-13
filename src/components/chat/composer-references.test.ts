import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "@tiptap/pm/model";
import { EditorState, NodeSelection, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { history, redo, undo } from "@tiptap/pm/history";
import { attachmentToken, composerDocument, serializeComposerDocument } from "@/lib/chat/composer-document";
import { appendSkillDirective } from "./skill-mention";
import { appendMentionDirective, formatMentionInsertion } from "./agent-mention";
import { composerReferenceContent, completedReferenceTransaction } from "./composer-references";

const agents = [
  { slug: "research", name: "Research Assistant", description: "Find and verify sources." },
  { slug: "sales", name: "Sales" },
];
const skills = [{ id: "xlsx", description: "Build spreadsheets." }, { id: "agent-profile" }];
const richDocument = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: composerReferenceContent(text, false, agents, skills) }],
});
const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*", group: "block" },
    text: { group: "inline" },
    hardBreak: { inline: true, group: "inline" },
    composerReference: {
      inline: true, group: "inline", atom: true,
      attrs: { kind: {}, id: {}, label: {}, token: {}, description: { default: null } },
    },
    composerAttachment: { inline: true, group: "inline", atom: true, attrs: { id: {}, filename: {} } },
  },
});
const textOf = (state: EditorState) => serializeComposerDocument(state.doc.toJSON());

test("icon references retain exact draft, clipboard, and send text beside files and line breaks", () => {
  const file = attachmentToken({ id: "file-1", filename: "Revenue $xlsx.csv" });
  const text = `Ask @Research Assistant to use $xlsx with ${file}\n$agent-profile too. $HOME costs $20.`;
  const doc = richDocument(text);
  assert.equal(serializeComposerDocument(doc), text);
  const content = doc.content[0].content;
  assert.deepEqual(content.filter((node) => node.type === "composerReference").map((node) => node.attrs?.id), ["research", "xlsx", "agent-profile"]);
  assert.equal(content.find((node) => node.type === "composerAttachment")?.attrs?.filename, "Revenue $xlsx.csv");
  const copied = schema.nodeFromJSON(doc).slice(1, schema.nodeFromJSON(doc).content.size - 1);
  assert.equal(copied.content.textBetween(0, copied.content.size, "\n", (node) => serializeComposerDocument(node.toJSON())), text);
  const t = (key: string, values?: Record<string, string | number>) => key.replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? name));
  const sent = appendSkillDirective(appendMentionDirective(text, text, agents, t), text, skills, t);
  assert.ok(sent.startsWith(text));
  assert.match(sent, /<agent-mention>/);
  assert.match(sent, /<use-skill>/);
});

test("restoring a reference into a different agent's composer leaves unavailable skills and agents literal", () => {
  const text = "$xlsx @Research Assistant $missing @unknown";
  const content = composerReferenceContent(text, false, [], []);
  assert.deepEqual(content, [{ type: "text", text }]);
  assert.deepEqual(composerReferenceContent("$xlsx @Sales", true, agents, skills), composerDocument("$xlsx @Sales", true).content?.[0].content);
});

test("an agent name containing a skill token resolves once as the enclosing mention", () => {
  const roster = [{ slug: "xlsx-helper", name: "Help $xlsx" }];
  const content = composerReferenceContent(formatMentionInsertion(roster[0], roster), false, roster, skills);
  assert.deepEqual(content.filter((node) => node.type === "composerReference").map((node) => node.attrs?.id), ["xlsx-helper"]);
});

test("typing a reference keeps the active word editable and maps the caret when space completes it", () => {
  const doc = schema.nodeFromJSON(composerDocument("$xlsx"));
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, 6) });
  assert.equal(completedReferenceTransaction(state, agents, skills), null);
  const spaced = state.apply(state.tr.insertText(" "));
  const transaction = completedReferenceTransaction(spaced, agents, skills);
  assert.ok(transaction);
  const finished = spaced.apply(transaction);
  assert.equal(finished.doc.firstChild?.firstChild?.type.name, "composerReference");
  assert.equal(finished.selection.from, 3);
  assert.equal(textOf(finished), "$xlsx ");
});

test("multiple completed references preserve following text, selection, and file positions", () => {
  const raw = `@Sales $xlsx ${attachmentToken({ id: "file-2", filename: "sales.csv" })} ready`;
  const doc = schema.nodeFromJSON(composerDocument(raw));
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size - 1) });
  const transaction = completedReferenceTransaction(state, agents, skills);
  assert.ok(transaction);
  const finished = state.apply(transaction);
  assert.equal(textOf(finished), raw);
  assert.equal(finished.selection.from, finished.doc.content.size - 1);
  assert.equal(completedReferenceTransaction(finished, agents, skills), null);
});

test("a shared first word does not prevent typing a longer agent name", () => {
  const roster = [...agents, { slug: "sales-ops", name: "Sales Ops" }];
  for (const text of ["@Sales ", "@Sales O", "@Sales Ops"]) {
    const doc = schema.nodeFromJSON(composerDocument(text));
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size - 1) });
    assert.equal(completedReferenceTransaction(state, roster, skills), null, text);
  }
  const doc = schema.nodeFromJSON(composerDocument("@Sales Ops "));
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size - 1) });
  const transaction = completedReferenceTransaction(state, roster, skills);
  assert.ok(transaction);
  assert.equal(state.apply(transaction).doc.firstChild?.firstChild?.attrs.id, "sales-ops");
});

test("reference completion and deletion support undo and redo without losing the original token", () => {
  let state = EditorState.create({
    schema,
    plugins: [history(), new Plugin({
      appendTransaction: (transactions, _old, next) => transactions.some((tr) => tr.docChanged)
        ? completedReferenceTransaction(next, agents, skills) : null,
    })],
  });
  const dispatch = (tr: Transaction) => { state = state.applyTransaction(tr).state; };
  dispatch(state.tr.insertText("$xlsx "));
  assert.equal(state.doc.firstChild?.firstChild?.type.name, "composerReference");
  assert.ok(undo(state, dispatch));
  assert.equal(textOf(state), "");
  assert.ok(redo(state, dispatch));
  assert.equal(textOf(state), "$xlsx ");
  dispatch(state.tr.setSelection(NodeSelection.create(state.doc, 1)).deleteSelection());
  assert.equal(textOf(state), " ");
  assert.ok(undo(state, dispatch));
  assert.equal(textOf(state), "$xlsx ");
});
