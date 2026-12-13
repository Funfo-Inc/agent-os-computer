/**
 * The editor agent reads (`GET /admin/editor/agents[/:slug]`, what the control
 * plane's agent list and agent page wait on) against real LibSQL storage.
 *
 * Guards:
 *  - the list returns exactly what reading each agent on its own returns, so
 *    the two read paths (list resolve vs. by-id resolve) can't drift;
 *  - a list costs one agent list and two version reads per agent — it used to
 *    re-list EVERY agent once per agent and read each agent's whole version
 *    history (~7 store reads per agent on a 74-agent workspace, 3.5-5 s);
 *  - a single read costs no agent list at all (it used to list everything
 *    and pick one — and every save did that three times);
 *  - the summary view is the list minus the prompt text, nothing else.
 *
 * `AGENT_LIST_BENCH=1` additionally times a 74-agent, 5-version workspace.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { Mastra } from "@mastra/core/mastra";
import { MastraEditor } from "@mastra/editor";
import { LibSQLStore } from "@mastra/libsql";

import {
  getEditorAgent,
  listEditorAgentSummaries,
  listEditorAgents,
  type RuntimeState,
} from "./agents.js";

const roots: string[] = [];
after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

type StoreCounts = { listResolved: number; listVersions: number; getVersion: number };

async function realState(
  agentCount: number,
  versionsEach: number,
): Promise<{ state: RuntimeState; slugs: string[]; counts: StoreCounts }> {
  const root = await mkdtemp(join(tmpdir(), "agent-list-read-cost-"));
  roots.push(root);
  await mkdir(join(root, "data"), { recursive: true });
  const storage = new LibSQLStore({ id: "agent-list-read-cost", url: `file:${root}/data/mastra.db` });
  const editor = new MastraEditor();
  new Mastra({ agents: {}, storage, editor });
  const agentsStore = await storage.getStore("agents");
  assert.ok(agentsStore, "agents storage domain");

  const slugs: string[] = [];
  for (let i = 0; i < agentCount; i += 1) {
    const id = `agent-${String(i).padStart(3, "0")}`;
    slugs.push(id);
    const snapshot = {
      name: `Agent ${i}`,
      description: `Does job ${i}`,
      // Real prompts run a few KB; the list's cost is dominated by how many
      // times those bytes are decoded, not by the row count alone.
      instructions: `You are agent ${i}. Be helpful and brief. `.repeat(120),
      model: { provider: "openai", name: "gpt-6" },
      tools: { web_search: {}, agent_run: {} },
      mcpClients: {},
      skills: {},
      skillsFormat: "xml" as const,
    };
    await editor.agent.create({ id, ...snapshot, metadata: { source: "test" } });
    let latest = await agentsStore.getLatestVersion(id);
    for (let v = 2; v <= versionsEach; v += 1) {
      const versionId = randomUUID();
      await agentsStore.createVersion({
        id: versionId,
        agentId: id,
        versionNumber: v,
        changedFields: ["instructions"],
        changeMessage: `edit ${v}`,
        ...snapshot,
        instructions: `${snapshot.instructions} Revision ${v}.`,
      });
      latest = await agentsStore.getVersion(versionId);
    }
    assert.ok(latest, "latest version");
    await editor.agent.update({
      id,
      activeVersionId: latest.id,
      status: "published",
      metadata: { source: "test", publishedVersionId: latest.id, publishedAt: new Date().toISOString() },
    });
  }

  // Count the reads the editor paths make, after seeding is done.
  const counts: StoreCounts = { listResolved: 0, listVersions: 0, getVersion: 0 };
  const listResolved = editor.agent.listResolved.bind(editor.agent);
  editor.agent.listResolved = (async (args) => {
    counts.listResolved += 1;
    return listResolved(args);
  }) as typeof editor.agent.listResolved;
  const listVersions = agentsStore.listVersions.bind(agentsStore);
  agentsStore.listVersions = (async (args) => {
    counts.listVersions += 1;
    return listVersions(args);
  }) as typeof agentsStore.listVersions;
  const getVersion = agentsStore.getVersion.bind(agentsStore);
  agentsStore.getVersion = (async (id) => {
    counts.getVersion += 1;
    return getVersion(id);
  }) as typeof agentsStore.getVersion;
  // The counters only see reads if the runtime gets the same store instance.
  assert.equal(await storage.getStore("agents"), agentsStore);

  const state = {
    env: { root, defaultModel: "openai/gpt-6" },
    editor,
    storage,
  } as unknown as RuntimeState;
  return { state, slugs, counts };
}

test("the list read returns exactly what reading each agent alone returns", async () => {
  const { state, slugs } = await realState(6, 3);
  const listed = await listEditorAgents(state);
  const single = await Promise.all(slugs.map((slug) => getEditorAgent(state, slug)));
  assert.deepEqual(
    listed.sort((a, b) => a.slug.localeCompare(b.slug)),
    single.sort((a, b) => (a?.slug ?? "").localeCompare(b?.slug ?? "")),
  );
  // And it really is the active version's snapshot that is listed.
  for (const agent of listed) {
    assert.equal(agent.activeVersionNumber, 3);
    assert.equal(agent.publishedVersionNumber, 3);
    assert.match(agent.instructions, /Revision 3\.$/);
    assert.deepEqual(agent.tool_names, ["web_search", "agent_run"]);
  }
});

test("an unknown slug reads as null, not as an error", async () => {
  const { state } = await realState(2, 1);
  assert.equal(await getEditorAgent(state, "nobody"), null);
});

// The only version read left per agent is the explicit active-version read the
// editor makes (it does not trust the resolved record for list fields; see
// storedAgentToRuntimeConfigWithVersion). `listResolved` resolved each agent's
// snapshot with its own `getVersion` through core 1.36; since the 1.75 store it
// resolves from the listed rows, so that second read is gone. The published
// version is the active one here, so it costs nothing extra. Before #870: N + N*N
// version reads and 3 + 3N agent lists.
test("a list read costs one agent list and one version read per agent", async () => {
  const agentCount = 12;
  const { state, counts } = await realState(agentCount, 3);
  const listed = await listEditorAgents(state);
  assert.equal(listed.length, agentCount);
  assert.deepEqual(counts, {
    // One `listStoredAgents`: a `listResolved` per stored status.
    listResolved: 3,
    listVersions: 0,
    getVersion: agentCount,
  });
});

test("a single read lists no agents at all", async () => {
  const { state, slugs, counts } = await realState(4, 2);
  await getEditorAgent(state, slugs[1] ?? "");
  assert.equal(counts.listResolved, 0);
  assert.equal(counts.listVersions, 0);
  // The by-id resolve plus the explicit active-version read.
  assert.ok(counts.getVersion <= 2, `getVersion ${counts.getVersion}`);
});

test("the summary view is the list without the prompt text", async () => {
  const { state } = await realState(3, 2);
  const [full, summaries] = await Promise.all([listEditorAgents(state), listEditorAgentSummaries(state)]);
  assert.deepEqual(
    summaries,
    full.map(({ instructions: _i, systemPrompt: _s, communicationRules: _c, ...rest }) => rest),
  );
  for (const row of summaries) {
    assert.ok(!("instructions" in row) && !("systemPrompt" in row) && !("communicationRules" in row));
    assert.equal(row.activeVersionNumber, 2);
  }
});

test("benchmark: a 74-agent, 5-version workspace", { skip: !process.env.AGENT_LIST_BENCH }, async () => {
  const { state, counts } = await realState(74, 5);
  const runs: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    const listed = await listEditorAgents(state);
    runs.push(Math.round(performance.now() - started));
    assert.equal(listed.length, 74);
  }
  console.log(`listEditorAgents x3: ${runs.join(" / ")} ms; store reads per list:`, {
    listResolved: counts.listResolved / 3,
    listVersions: counts.listVersions / 3,
    getVersion: counts.getVersion / 3,
  });
  const summaryStarted = performance.now();
  const summaries = await listEditorAgentSummaries(state);
  console.log(
    `listEditorAgentSummaries: ${Math.round(performance.now() - summaryStarted)} ms;`,
    `${Math.round(JSON.stringify(summaries).length / 1024)} KB vs full`,
    `${Math.round(JSON.stringify(await listEditorAgents(state)).length / 1024)} KB`,
  );
});
