import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { appendHtmlNote, editHtmlPage, isHtmlPage, replaceHtmlSheet, serializeHtmlPage, parseHtmlPage } from "./html-page.js";
import { getProjectIndexStore, ProjectWriteConflictError } from "./store.js";

const first = '<section data-sheet="start" aria-label="Opening"><h1>First shift</h1><p>Calibrate grinder</p><a href="coffee.html">Guide</a><span hidden>concealed</span></section>';
const second = '<section data-sheet="sales" data-orientation="landscape"><p>Margin breakdown</p></section>';
const body = '<style>.concealed{color:pink}</style>\n' + first + '\n' + second + '<script>const concealed=1</script>';
const frontmatter = { type: "Page", title: "Daily operations", pinned: true };

test("HTML Pages have stable sheets and round-trip metadata safely", () => {
  for (const path of ["assets/a.html", "a.html", "pages/../a.html", "pages/.private/a.htm", "pages//a.html"]) {
    assert.equal(isHtmlPage(path), false);
  }
  for (const invalid of ["", "<p>outside</p>", first + first, "<!doctype html>" + first, first + "<p>unpaged</p>", second.replace("landscape", "wide"), first.replace("</section>", ""), first.replace("start", "a b")]) {
    assert.throws(() => serializeHtmlPage(frontmatter, invalid));
  }
  assert.throws(() => replaceHtmlSheet(body, "sales", '</section><section data-sheet="injected">'), /one sheet only/);
  const metadata = { ...frontmatter, title: "</script><img src=x>" };
  const html = serializeHtmlPage(metadata, body);
  assert.ok(!html.includes(metadata.title));
  const page = parseHtmlPage(html);
  assert.equal(page.frontmatter.title, metadata.title);
  assert.equal(serializeHtmlPage(page.frontmatter, page.source), html);
});

test("notes share one sheet, and a full one is followed by the next", () => {
  let page = appendHtmlNote(first, "メモ", "2026-12-12 (Ada): <b>one</b>");
  page = appendHtmlNote(page, "メモ", "2026-12-12 (Ada): two");
  const sheets = parseHtmlPage(serializeHtmlPage(frontmatter, page)).sheets;
  assert.deepEqual(sheets.map(sheet => sheet.id), ["start", "notes"]);
  assert.equal(sheets[1]!.title, "メモ");
  assert.match(page, /<h2>メモ<\/h2><p data-note>2026-12-12 \(Ada\): &lt;b&gt;one&lt;\/b&gt;<\/p><p data-note>2026-12-12 \(Ada\): two<\/p><\/section>$/);

  // A heading with a quote stays inside its attribute.
  assert.equal(parseHtmlPage(serializeHtmlPage(frontmatter, appendHtmlNote(first, 'A "quoted" note', "x"))).sheets[1]!.title, 'A "quoted" note');

  // Sixty long notes do not fit one sheet of paper.
  let long = first;
  for (let i = 0; i < 60; i += 1) long = appendHtmlNote(long, "Notes", "あ".repeat(200));
  const ids = parseHtmlPage(serializeHtmlPage(frontmatter, long)).sheets.map(sheet => sheet.id);
  assert.deepEqual(ids.slice(0, 3), ["start", "notes", "notes-2"]);
  assert.ok(ids.length > 3 && ids.length < 20, `${ids.length} sheets`);

  // A notes sheet the agent wrote itself takes the note, whatever its case.
  const own = appendHtmlNote(first + '<section data-sheet="Notes"><p>Mine</p></section>', "Notes", "x");
  assert.match(own, /data-sheet="Notes"><p>Mine<\/p><p data-note>x<\/p><\/section>$/);
});

test("an edit keeps the rest of the file, a head Agent OS did not write included", () => {
  const own = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>Old &amp; title</title>
<style>.brand{color:teal}</style><link rel="stylesheet" href="theme.css"></head>
<body class="report">${first}</body></html>
`;
  const body = first.replace("Calibrate grinder", "Rinse the group head");
  const edited = editHtmlPage(own, body);
  assert.equal(edited, own.replace("Calibrate grinder", "Rinse the group head"));
  assert.equal(parseHtmlPage(edited).source, body);

  // Properties go into the head that is there: the title in place, the rest added once.
  const pinned = editHtmlPage(own, first, { type: "Page", title: "New <title>", pinned: true });
  assert.ok(pinned.includes('<head><script type="application/json" id="agent-os-page">{"type":"Page","title":"New \\u003ctitle>","pinned":true}</script><meta charset="utf-8">'));
  assert.match(pinned, /<title>New &lt;title&gt;<\/title>/);
  assert.ok(pinned.includes('<style>.brand{color:teal}</style><link rel="stylesheet" href="theme.css">'));
  assert.ok(pinned.includes('<html lang="ja">') && pinned.includes('<body class="report">'));
  const read = parseHtmlPage(pinned);
  assert.equal(read.frontmatter.title, "New <title>");
  assert.equal(read.frontmatter.pinned, true);
  const again = editHtmlPage(pinned, first, { type: "Page", title: "New <title>", pinned: false });
  assert.equal(again.match(/id="agent-os-page"/g)?.length, 1);
  assert.equal(parseHtmlPage(again).frontmatter.pinned, false);

  // What project_upsert wrote changes only where it is edited.
  const ours = serializeHtmlPage(frontmatter, first);
  assert.equal(editHtmlPage(ours, first), ours);
  assert.equal(editHtmlPage(ours, body), ours.replace("Calibrate grinder", "Rinse the group head"));

  // A file that is only sheets stays only sheets, and takes the wrapper when it needs properties.
  assert.equal(editHtmlPage(first, body), body);
  assert.equal(editHtmlPage(first, body, frontmatter), serializeHtmlPage(frontmatter, body));

  // Content outside a sheet is refused whichever way it arrives.
  assert.throws(() => editHtmlPage(own, first + "<p>loose</p>"), /inside top-level/);
  assert.throws(() => editHtmlPage(own, first + "</body><p>after</p>"));
});

test("HTML in the Page lifecycle, search, graph, brief, edits and restore", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-html-page-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "data"));
  const store = getProjectIndexStore(root);
  const projectId = "p-html";
  const path = "pages/open.html";
  const opts = { agentSlug: "writer", projectId, path };
  await store.syncAgentMembership(opts.agentSlug, [{ projectId, role: "contributor" }]);
  await store.upsertPage({ ...opts, path: "pages/coffee.html", frontmatter: { type: "Page", title: "Coffee" }, body: second });
  const saved = await store.upsertPage({ ...opts, frontmatter, body });
  const page = await store.readPage(opts);
  assert.deepEqual(page.sheets, [{ id: "start", title: "Opening", orientation: "portrait" }, { id: "sales", title: "sales", orientation: "landscape" }]);
  assert.equal(page.hash, saved.hash);
  assert.equal((await store.readPage({ ...opts, source: true })).body, body);
  assert.match(page.body, /Calibrate grinder/);
  assert.doesNotMatch(page.body, /concealed|<section/);
  assert.equal(page.outgoing[0]?.path, "pages/coffee.html");
  assert.equal((await store.searchIn([projectId], { query: "Calibrate" })).hits[0]?.path, path);
  assert.equal((await store.searchUiIn(projectId, "Calibrate", 40, "Pages")).hits.length, 1);
  assert.equal((await store.searchUiIn(projectId, "concealed")).hits.length, 0);
  assert.equal((await store.listAssetsIn(projectId)).assets.length, 0);
  const brief = await store.projectBrief(opts);
  assert.match(brief!, /Calibrate grinder/);
  assert.doesNotMatch(brief!, /concealed/);
  const rev = (await store.pageHistoryIn(projectId, path))[0]!.rev;
  const edit = { ...opts, expectedHash: saved.hash, section: "sales", newText: "<p>Revised</p>" };
  await store.editPage(edit);
  await assert.rejects(store.editPage(edit), ProjectWriteConflictError);
  assert.equal((await store.readIn(projectId, path))?.body, body.replace("Margin breakdown", "Revised"));
  const note = await store.addNote({ ...opts, text: "<em>Feedback</em>" });
  assert.match((await store.readIn(projectId, path))!.body, /&lt;em&gt;Feedback/);
  await store.restorePageIn(projectId, { path, rev, expectedHash: note.hash, actor: "wei", actorKind: "user" });
  assert.equal((await store.readPage(opts)).hash, saved.hash);
  await store.deletePage(opts);
  assert.equal(await store.readIn(projectId, path), null);
});

test("a file an agent saved directly keeps its head through a pin, an edit and a note", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-html-own-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "data"));
  const store = getProjectIndexStore(root);
  const projectId = "p-own";
  const path = "pages/handmade.html";
  const opts = { agentSlug: "writer", projectId, path };
  await store.syncAgentMembership(opts.agentSlug, [{ projectId, role: "contributor" }]);
  const head = '<head><meta charset="utf-8"><title>Handmade</title><style>.brand{color:teal}</style></head>';
  await mkdir(join(root, "projects", projectId, "pages"), { recursive: true });
  await writeFile(join(root, "projects", projectId, path), `<!doctype html><html>${head}<body>${first}</body></html>`);
  const onDisk = () => readFile(join(root, "projects", projectId, path), "utf8");

  // The web app's "Pin for agents": the whole Page saved again with one property changed.
  const page = (await store.readIn(projectId, path))!;
  assert.equal(page.body, first);
  const pinned = await store.upsertPageIn(projectId, {
    path, frontmatter: { ...page.frontmatter, pinned: true }, body: page.body, expectedHash: page.hash, actor: "wei", actorKind: "user",
  });
  assert.ok((await onDisk()).includes("<style>.brand{color:teal}</style>"));
  assert.equal((await store.readIn(projectId, path))!.frontmatter.pinned, true);

  const edited = await store.editPage({ ...opts, expectedHash: pinned.hash, section: "start", newText: "<p>Rinse the group head</p>" });
  await store.addNote({ ...opts, text: "Checked on Saturday" });
  const file = await onDisk();
  assert.ok(file.includes("<style>.brand{color:teal}</style>") && file.includes("<title>Handmade</title>"));
  assert.match(file, /Rinse the group head<\/p><\/section>\n<section data-sheet="notes"/);
  assert.notEqual(edited.hash, pinned.hash);

  // A new body is a replacement: it takes the standard wrapper.
  const now = (await store.readIn(projectId, path))!;
  await store.upsertPage({ ...opts, frontmatter: { type: "Page", title: "Rewritten" }, body: second, expectedHash: now.hash! });
  assert.ok(!(await onDisk()).includes(".brand"));
});
