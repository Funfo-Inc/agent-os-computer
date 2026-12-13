import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore } from "../projects/store.js";
import { AGENT_RUN_TOOL_ID } from "./agent-run.js";
import { PROJECT_MEMBER_LIST_TOOL_ID } from "./project-admin.js";
import { PROJECT_HISTORY_TOOL_ID } from "./project-history.js";
import {
  autoProjectToolsForMemberships,
  PROJECT_DELETE_TOOL_ID,
  PROJECT_EDIT_TOOL_ID,
  PROJECT_MEMBER_READ_TOOLS,
  PROJECT_MEMBER_TEAM_TOOLS,
  PROJECT_MEMBER_WRITE_TOOLS,
  PROJECT_NOTE_TOOL_ID,
  PROJECT_READ_TOOL_ID,
  PROJECT_SEARCH_TOOL_ID,
  PROJECT_UPSERT_TOOL_ID,
  TABLE_CREATE_TOOL_ID,
  TABLE_LIST_TOOL_ID,
  TABLE_QUERY_TOOL_ID,
  TABLE_ROW_ADD_TOOL_ID,
  TABLE_ROW_DELETE_TOOL_ID,
  TABLE_ROW_UPDATE_TOOL_ID,
  TABLE_ROWS_ADD_TOOL_ID,
} from "./projects.js";

const READ_IDS = [
  PROJECT_SEARCH_TOOL_ID,
  PROJECT_READ_TOOL_ID,
  PROJECT_HISTORY_TOOL_ID,
  TABLE_LIST_TOOL_ID,
  TABLE_QUERY_TOOL_ID,
].sort();
const WRITE_IDS = [
  PROJECT_UPSERT_TOOL_ID,
  PROJECT_EDIT_TOOL_ID,
  PROJECT_NOTE_TOOL_ID,
  PROJECT_DELETE_TOOL_ID,
  TABLE_CREATE_TOOL_ID,
  TABLE_ROW_ADD_TOOL_ID,
  TABLE_ROWS_ADD_TOOL_ID,
  TABLE_ROW_UPDATE_TOOL_ID,
  TABLE_ROW_DELETE_TOOL_ID,
].sort();
// The teammate set rides ANY membership — see PROJECT_MEMBER_TEAM_TOOLS.
// agent_run only: dispatch runs inline, so the background-lane collectors
// (agent_run_status / agent_run_cancel) were retired.
const TEAM_IDS = [PROJECT_MEMBER_LIST_TOOL_ID, AGENT_RUN_TOOL_ID].sort();

describe("autoProjectToolsForMemberships", () => {
  it("injects nothing for an agent with no memberships", () => {
    assert.deepEqual(autoProjectToolsForMemberships([]), {});
  });

  it("gives a viewer the read set plus the teammate set, and no write tools", () => {
    const tools = autoProjectToolsForMemberships([{ role: "viewer" }]);
    assert.deepEqual(Object.keys(tools).sort(), [...READ_IDS, ...TEAM_IDS].sort());
  });

  it("gives a contributor full Page + Table CRUD", () => {
    const tools = autoProjectToolsForMemberships([{ role: "contributor" }]);
    assert.deepEqual(Object.keys(tools).sort(), [...READ_IDS, ...TEAM_IDS, ...WRITE_IDS].sort());
  });

  it("adds the write set when ANY membership is writable (per-Project checks stay in the tools)", () => {
    const tools = autoProjectToolsForMemberships([{ role: "viewer" }, { role: "owner" }]);
    assert.deepEqual(Object.keys(tools).sort(), [...READ_IDS, ...TEAM_IDS, ...WRITE_IDS].sort());
  });

  it("keeps the exported sets aligned with the id lists", () => {
    assert.deepEqual(Object.keys(PROJECT_MEMBER_READ_TOOLS).sort(), READ_IDS);
    assert.deepEqual(Object.keys(PROJECT_MEMBER_TEAM_TOOLS).sort(), TEAM_IDS);
    assert.deepEqual(Object.keys(PROJECT_MEMBER_WRITE_TOOLS).sort(), WRITE_IDS);
  });

  it("hands a member the dispatch tool", () => {
    const tools = autoProjectToolsForMemberships([{ role: "viewer" }]);
    assert.ok(tools[AGENT_RUN_TOOL_ID], `${AGENT_RUN_TOOL_ID} must ride membership`);
  });
});

describe("store agent-scoped membership + page delete", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-auto-attach-"));
    await mkdir(join(root, "data"), { recursive: true });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("returns roles from the mirror and fails closed for unknown agents", async () => {
    const store = getProjectIndexStore(root);
    await store.syncAgentMembership("helper", [
      { projectId: "p-1", role: "viewer" },
      { projectId: "p-2", role: "contributor" },
    ]);

    const memberships = await store.agentMemberships("helper");
    assert.deepEqual(
      memberships.map((m) => `${m.projectId}:${m.role}`).sort(),
      ["p-1:viewer", "p-2:contributor"],
    );
    // The injection derives both tool sets and allowedPaths from this one call.
    const tools = autoProjectToolsForMemberships(memberships);
    assert.ok(tools[PROJECT_UPSERT_TOOL_ID]);

    assert.deepEqual(await store.agentMemberships("stranger"), []);
    assert.deepEqual(autoProjectToolsForMemberships(await store.agentMemberships("stranger")), {});
  });

  it("deletePage enforces the contributor role and removes file + index doc", async () => {
    const store = getProjectIndexStore(root);
    await store.syncAgentMembership("writer", [{ projectId: "p-del", role: "contributor" }]);
    await store.syncAgentMembership("watcher", [{ projectId: "p-del", role: "viewer" }]);

    await store.upsertPage({
      agentSlug: "writer",
      path: "pages/scratch.md",
      frontmatter: { type: "Page" },
      body: "Temporary scratch page.",
    });
    const abs = join(root, "projects", "p-del", "pages", "scratch.md");
    assert.ok(await stat(abs).then(() => true, () => false));

    await assert.rejects(
      store.deletePage({ agentSlug: "watcher", path: "pages/scratch.md" }),
      /not a contributor/,
    );

    await store.deletePage({ agentSlug: "writer", path: "pages/scratch.md" });
    assert.equal(await stat(abs).then(() => true, () => false), false);
    const { hits } = await store.search({ agentSlug: "writer", query: "scratch" });
    assert.equal(hits.length, 0);
  });
});
