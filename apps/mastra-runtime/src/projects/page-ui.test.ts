import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseHtmlPage, serializeHtmlPage } from "./html-page.js";
import { getProjectIndexStore } from "./store.js";

const fragment = '<section data-sheet="release" class="pui stack"><h1>Campaign launch</h1></section>';
const metadata = { type: "Guide", title: "Review" };

test("Page UI is explicit, offline, isolated from search and cannot inject a CSS value", async () => {
  const custom = '<section data-sheet="guide"><code>class="pui"</code></section>';
  assert.doesNotMatch(serializeHtmlPage(metadata, custom), /agent-os-page-ui/);
  assert.equal(parseHtmlPage(serializeHtmlPage({ ...metadata, page_accent: "gold" }, custom)).frontmatter.page_accent, undefined);
  const attack = 'red"></html><script>attack()</script>';
  const raw = serializeHtmlPage({ ...metadata, page_accent: attack }, fragment);
  assert.ok(!raw.includes(attack));
  assert.match(raw, /data-page-accent="emerald"/);
  assert.doesNotMatch(raw, /<script[^>]+src=|<link.*stylesheet/);
  for (const name of ["brief", "launch", "report", "workshop", "dashboard"]) {
    const html = await readFile(new URL(`../../default-skills/project-authoring/assets/${name}.html`, import.meta.url), "utf8");
    const file = serializeHtmlPage({ ...metadata, page_accent: "gold" }, html);
    const page = parseHtmlPage(file);
    assert.equal(page.source, html);
    assert.equal(page.frontmatter.page_accent, "gold");
    assert.equal(page.sheets.length, 1);
    assert.match(file, /<style id="agent-os-page-ui">/);
    assert.doesNotMatch(page.body, /DOMContentLoaded|utm_medium|setInterval|button\.onclick/);
    assert.equal(serializeHtmlPage(page.frontmatter, page.source), file);
  }
});

test("concurrent first Pages, edits, replacement and reindex keep one accent per Project", async t => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-page-ui-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "data"));
  const store = getProjectIndexStore(root);
  const agentSlug = "writer";
  const projectId = "launch";
  await store.syncAgentMembership(agentSlug, [projectId, "another"].map(projectId => ({ projectId, role: "contributor" as const })));
  const save = (path: string, accent?: string, id = projectId) => store.upsertPage({
    agentSlug, projectId: id, path, frontmatter: { ...metadata, page_accent: accent }, body: fragment,
  });
  const path = "pages/z.htm";
  const [first] = await Promise.all([save(path, "azure"), save("pages/a.html", "orange")]);
  const opts = { projectId, path, agentSlug };
  const page = await store.readPage(opts);
  assert.equal(page.frontmatter.page_accent, "azure");
  assert.equal((await store.readIn(projectId, "pages/a.html"))?.frontmatter.page_accent, "azure");
  const edited = await store.editPage({ ...opts, expectedHash: first.hash, frontmatter: { pinned: true, page_accent: "gold" },
    section: "release", newText: "<h1>Approved</h1>" });
  assert.equal((await store.readPage(opts)).frontmatter.page_accent, "azure");
  await store.upsertPage({ ...opts, body: fragment, frontmatter: metadata, expectedHash: edited.hash });
  await store.reindex(projectId);
  await save("pages/after.html");
  await save("pages/after.html", "gold", "another");
  assert.equal((await store.readIn("another", "pages/after.html"))?.frontmatter.page_accent, "gold");
  for (const name of [path, "pages/a.html", "pages/after.html"]) {
    const raw = await readFile(join(root, "projects", projectId, name), "utf8");
    assert.match(raw, /data-page-accent="azure"/);
    assert.equal(parseHtmlPage(raw).frontmatter.page_accent, "azure");
    assert.equal(parseHtmlPage(raw).source, fragment);
  }
});
