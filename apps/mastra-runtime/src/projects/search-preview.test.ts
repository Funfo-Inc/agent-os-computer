import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appSearchText, searchSnippet } from "./search-preview.js";
import { getProjectIndexStore, projectBundleDir } from "./store.js";
import { getProjectTablesStore } from "./tables.js";

test("a card without a lead paragraph uses its own first sheet, while search sees both", () => {
  const html = '<title>Planning</title><style>p{color:red}</style>' +
    '<section data-sheet="plan"><header>Studio</header><h2>December plan</h2>' +
    '<p aria-hidden="true">Draft</p><span>Link audit</span><span>3 of 4</span><button>Reset</button></section>' +
    '<section data-sheet="sales"><p>Revenue increased.</p></section>';
  assert.equal(appSearchText(html, "card").text, "December plan Link audit 3 of 4");
  assert.match(appSearchText(html).text, /Studio.*December plan.*Reset.*Revenue increased\./);
});

test("app previews search readable text, decode entities, and exclude source/hidden text", () => {
  const doc = appSearchText(
    '<!doctype html><title>My &amp; app</title><style>.x{secret: yes}</style><script>const password="secret"</script><div hidden>private</div><div aria-hidden="true">private</div><p>今後<strong>7日間</strong>の予定 &amp; tasks</p>',
  );
  assert.equal(doc.title, "My & app");
  assert.ok(searchSnippet("ﬃ".repeat(200) + "7日間", "7日間").includes("7日間"));
  assert.equal(doc.text, "今後7日間の予定 & tasks");
  assert.ok(
    searchSnippet(
      "unrelated ".repeat(60) + "今後7日間の予定",
      "7日間",
    ).includes("7日間"),
  );
});

test("UI search returns contextual excerpts, scopes apps, and resolves a row beyond page one", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-search-"));
  try {
    await mkdir(join(root, "data"), { recursive: true });
    const bundle = projectBundleDir(root, "project");
    await mkdir(join(bundle, "pages"), { recursive: true });
    await mkdir(join(bundle, "apps"), { recursive: true });
    await writeFile(
      join(bundle, "pages/today.md"),
      "---\ntype: Page\ntitle: 今日のToDo\n---\n今後7日間の予定を確認します。",
    );
    await writeFile(
      join(bundle, "apps/today.html"),
      '<title>ToDo dashboard</title><h1>今後7日間の予定</h1><script>const hidden="password"</script>',
    );
    const other = projectBundleDir(root, "other");
    await mkdir(other, { recursive: true });
    await writeFile(join(other, "private.html"), "<p>7日間 secret</p>");
    const store = getProjectIndexStore(root);
    const tables = getProjectTablesStore(root);
    const table = await tables.createTableIn("project", {
      title: "ToDoリスト",
      fields: [{ name: "Task", type: "text" }],
    });
    for (let i = 0; i < 502; i++)
      await tables.addRowIn("project", table.id, {
        id: `r-${String(i).padStart(4, "0")}`,
        cells: { Task: i === 501 ? "今後7日間のフォローアップ" : `Task ${i}` },
      });
    const { hits } = await store.searchUiIn("project", "7日間");
    assert.ok(
      hits.some(
        (h) => h.path === "pages/today.md" && h.snippet?.includes("7日間"),
      ),
    );
    assert.ok(
      hits.some((h) => h.type === "App" && h.snippet?.includes("7日間")),
    );
    assert.ok(
      hits.some(
        (h) => h.path === `~${table.id}/r-0501` && h.context === "ToDoリスト",
      ),
    );
    assert.ok(hits.every((h) => h.projectId === "project"));
    assert.equal(
      (await store.searchUiIn("project", "password")).hits.length,
      0,
    );
    assert.equal(
      (await store.searchUiIn("project", "7日間", 1, "Apps")).hits[0]?.type,
      "App",
    );
    assert.ok(
      (
        await store.searchUiIn("project", "7日間", 1, "Tables")
      ).hits[0]?.path.startsWith("~"),
    );
    assert.equal(await tables.rowOffsetIn("project", table.id, "r-0501"), 501);
    assert.equal(
      await tables.rowOffsetIn("project", "different-table", "r-0501"),
      null,
    );
    assert.equal(
      await tables.rowOffsetIn("project", table.id, "deleted"),
      null,
    );
    const page = await tables.listRowsIn("project", table.id, {
      offset: 500,
      limit: 500,
    });
    assert.equal(page[1]?.id, "r-0501");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
