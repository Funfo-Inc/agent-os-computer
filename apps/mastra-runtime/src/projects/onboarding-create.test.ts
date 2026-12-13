import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import { registerProjectRoutes } from "../routes/projects.js";
import { getProjectIndexStore, projectBundleDir } from "./store.js";
import { ProjectTablesStore } from "./tables.js";

test("stable Table creation is atomic and does not replace member edits", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-onboarding-tables-"));
  const tables = new ProjectTablesStore(root);
  try {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        tables.createTableIn("project", {
          id: "reserved-budget",
          title: "Budget",
          fields: [{ name: "Cost", type: "number" }],
        }),
      ),
    );
    assert.ok(results.every((table) => table.id === "reserved-budget"));
    assert.equal((await tables.listTablesIn("project")).length, 1);
    await tables.updateTableIn("project", "reserved-budget", {
      title: "My budget",
    });
    await tables.addRowIn("project", "reserved-budget", {
      id: "my-row",
      cells: { Cost: 41 },
    });
    const retried = await tables.createTableIn("project", {
      id: "reserved-budget",
      title: "Seed title",
      fields: [{ name: "Other", type: "text" }],
    });
    assert.equal(retried.title, "My budget");
    assert.deepEqual(retried.fields, [{ name: "Cost", type: "number" }]);
    assert.equal(
      (await tables.listRowsIn("project", "reserved-budget"))[0]?.cells.Cost,
      41,
    );
    const ordinary = await tables.createTableIn("project", { title: "Budget" });
    assert.notEqual(ordinary.id, "reserved-budget");
    for (const id of ["", "../other", "has spaces", "x".repeat(129)]) {
      await assert.rejects(
        tables.createTableIn("project", { id, title: "Rejected" }),
        /invalid table id/,
      );
    }
  } finally {
    await tables.deleteProjectIn("project");
    await rm(root, { recursive: true, force: true });
  }
});

test("create-only App publication chooses one complete file and preserves it on retries", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-onboarding-app-"));
  await mkdir(join(root, "data"));
  const store = getProjectIndexStore(root);
  try {
    const path = "assets/budget.html";
    const candidates = ["<h1>First</h1>", "<h1>Second</h1>"];
    const results = await Promise.all(
      candidates.map((content) =>
        store.writeAssetIn("project", path, Buffer.from(content), {
          createOnly: true,
        }),
      ),
    );
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(
      results.filter(
        (result) => !result.ok && result.reason === "already-exists",
      ).length,
      1,
    );
    const winner = await store.readAssetIn("project", path);
    assert.ok(winner.ok);
    assert.ok(candidates.includes(winner.bytes.toString()));
    assert.deepEqual(
      await store.writeAssetIn("project", path, Buffer.from("overwrite"), {
        createOnly: true,
      }),
      { ok: false, reason: "already-exists" },
    );
    assert.deepEqual(
      await readdir(join(projectBundleDir(root, "project"), "assets")),
      ["budget.html"],
    );
    assert.ok(
      (await store.writeAssetIn("project", path, Buffer.from("normal edit")))
        .ok,
    );
    const edited = await store.readAssetIn("project", path);
    assert.ok(edited.ok);
    assert.equal(edited.bytes.toString(), "normal edit");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("HTTP contract advertises idempotency and honors stable IDs and asset preconditions", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-os-onboarding-routes-"));
  await mkdir(join(root, "data"));
  const app = new Hono() as Parameters<typeof registerProjectRoutes>[0];
  registerProjectRoutes(app, { root });
  const base = "http://local/v1/projects/project";
  try {
    assert.deepEqual(await (await app.request(`${base}/capabilities`)).json(), {
      idempotent_table_create: true,
      create_only_assets: true,
    });
    const create = (title: string) =>
      app.request(`${base}/tables`, {
        method: "POST",
        body: JSON.stringify({ id: "known-table", title }),
      });
    const first = (await (await create("First title")).json()) as {
      table: { id: string };
    };
    const second = (await (await create("Second title")).json()) as {
      table: { title: string };
    };
    assert.equal(first.table.id, "known-table");
    assert.equal(second.table.title, "First title");
    const write = (body: string) =>
      app.request(`${base}/assets/app.html`, {
        method: "PUT",
        headers: { "If-None-Match": "*" },
        body,
      });
    assert.equal((await write("complete content")).status, 200);
    assert.equal((await write("retry content")).status, 412);
    assert.equal(
      await (await app.request(`${base}/assets/app.html`)).text(),
      "complete content",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
