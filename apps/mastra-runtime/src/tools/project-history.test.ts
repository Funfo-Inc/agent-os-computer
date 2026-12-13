/**
 * `project_history` end to end: Page versions and Table rows from people,
 * agents and the shell, reported for a window with who did what — people by
 * name, never by address — and one version opened by rev.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore, projectBundleDir } from "../projects/store.js";
import { getProjectTablesStore } from "../projects/tables.js";
import { projectHistoryTool } from "./project-history.js";

type Result = {
  project_id: string;
  page_history_starts_at: string | null;
  page_changes: {
    path: string;
    url: string | null;
    rev: string;
    who: string | null;
    who_kind: string;
    change: string;
    diff: string | null;
    diff_truncated: boolean;
  }[];
  more_page_changes: boolean;
  table_changes: { change: string; table: string; row_id: string | null; who: string | null; who_kind: string; cells: string | null }[];
};

const ENV_KEYS = ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"] as const;

describe("project_history", () => {
  let root: string;
  let server: Server;
  const asked: string[][] = [];
  const saved: Record<string, string | undefined> = {};

  const run = (input: Record<string, unknown>, slug = "pm") =>
    (projectHistoryTool.execute as unknown as (i: unknown, c: unknown) => Promise<Result>)(input, {
      agent: { agentId: slug },
      requestContext: { get: (key: string) => (key === "user_id" ? "u-asker" : undefined) },
    });

  before(async () => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    root = await mkdtemp(join(tmpdir(), "agent-os-project-history-"));
    await mkdir(join(root, "data"), { recursive: true });
    // The control plane's name lookup: Aki is a member, the leaver is not.
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        assert.equal(req.url, "/api/runtime/members/names");
        const { actors } = JSON.parse(body) as { actors: string[] };
        asked.push(actors);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ names: actors.includes("aki@example.com") ? { "aki@example.com": "Aki Tanaka" } : {} }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    process.env.MASTRA_ROOT = root;
    process.env.TENANT_ID = "t_test";
    process.env.FUNFO_GATEWAY_SECRET = "secret";
    process.env.APP_URL = `http://127.0.0.1:${port}`;

    const index = getProjectIndexStore(root);
    await index.syncAgentMembership("pm", [{ projectId: "p-1", role: "viewer" }]);
    const save = (path: string, body: string, actor: string, actorKind: "user" | "agent" = "user") =>
      index.upsertPageIn("p-1", { path, frontmatter: { type: "Page", title: "Plan" }, body, actor, actorKind });

    await save("pages/plan.md", "Goal: ship in May.", "aki@example.com");
    await save("pages/plan.md", "Goal: ship in June.", "researcher", "agent");
    await save("pages/notes.md", "Kickoff notes.", "left@example.com");
    // A shell write nobody can be named for.
    await writeFile(
      join(projectBundleDir(root, "p-1"), "pages", "notes.md"),
      "---\ntype: Page\ntitle: Plan\n---\n\nKickoff notes.\n\nFrom the shell.\n",
    );

    const tables = getProjectTablesStore(root);
    const table = await tables.createTableIn("p-1", {
      title: "Leads",
      fields: [{ name: "name", type: "text" }],
      actor: "aki@example.com",
      actorKind: "user",
    });
    const row = await tables.addRowIn("p-1", table.id, { cells: { name: "Acme" }, actor: "researcher", actorKind: "agent" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await tables.updateRowIn("p-1", table.id, row.id, { cells: { name: "Acme Inc" }, actor: "aki@example.com", actorKind: "user" });
  });

  after(async () => {
    server.close();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await rm(root, { recursive: true, force: true });
  });

  it("reports the last day's Page versions, newest first, with who and what changed", async () => {
    const result = await run({});
    assert.equal(result.project_id, "p-1");
    assert.ok(result.page_history_starts_at);
    assert.deepEqual(
      result.page_changes.map((c) => [c.path, c.change, c.who_kind, c.who]),
      [
        ["pages/notes.md", "edited_directly", "unknown", null],
        ["pages/notes.md", "created", "person", "left"],
        ["pages/plan.md", "edited", "agent", "researcher"],
        ["pages/plan.md", "created", "person", "Aki Tanaka"],
      ],
    );
    const june = result.page_changes[2];
    assert.match(june?.diff ?? "", /-Goal: ship in May\./);
    assert.match(june?.diff ?? "", /\+Goal: ship in June\./);
    assert.equal(june?.url, `${process.env.APP_URL}/projects/p-1/pages/pages/plan.md`);
    assert.equal(result.more_page_changes, false);
  });

  it("reports Tables created, rows added, and each row's last edit", async () => {
    const result = await run({});
    assert.deepEqual(
      result.table_changes.map((c) => [c.change, c.table, c.who_kind, c.who]),
      [
        ["row_edited", "Leads", "person", "Aki Tanaka"],
        ["row_added", "Leads", "agent", "researcher"],
        ["table_created", "Leads", "person", "Aki Tanaka"],
      ],
    );
    assert.equal(result.table_changes[0]?.cells, JSON.stringify({ name: "Acme Inc" }));
  });

  it("never hands the agent an email address", async () => {
    const result = await run({});
    assert.doesNotMatch(JSON.stringify(result), /@example\.com/);
    // Asked once per call, for the people only (agents are named by slug).
    assert.deepEqual(asked.at(-1)?.sort(), ["aki@example.com", "left@example.com"]);
  });

  it("opens one version by rev with its full diff", async () => {
    const listed = await run({ path: "pages/plan.md" });
    assert.deepEqual(listed.table_changes, []);
    const rev = listed.page_changes[0]?.rev.slice(0, 10);
    const one = await run({ path: "pages/plan.md", rev });
    assert.equal(one.page_changes.length, 1);
    assert.equal(one.page_changes[0]?.who, "researcher");
    assert.match(one.page_changes[0]?.diff ?? "", /\+Goal: ship in June\./);
  });

  it("returns nothing for a window with no changes", async () => {
    const result = await run({ since: "2020-01-01T00:00:00Z", until: "2020-01-02T00:00:00+09:00" });
    assert.deepEqual(result.page_changes, []);
    assert.deepEqual(result.table_changes, []);
  });

  it("refuses a Project the agent is not on, and a bad timestamp", async () => {
    await assert.rejects(run({}, "stranger"), /not a member of any Project/);
    await assert.rejects(run({ project_id: "p-other" }), /not a member of that Project/);
    await assert.rejects(run({ since: "yesterday" }), /not an ISO 8601 timestamp/);
  });
});
