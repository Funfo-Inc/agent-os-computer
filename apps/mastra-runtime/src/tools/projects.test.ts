/**
 * What the Project write/read tools hand BACK to an agent. The link matters as
 * much as the write: an agent that just filed a Page has no other way to give a
 * person something clickable — the app's base URL is in this process's env, and
 * the shell path (`/pages/<bundle path>`, where the bundle path starts with
 * `pages/` too) is not a shape to leave a model guessing at.
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore, type TreeEntry } from "../projects/store.js";
import {
  PAGE_READ_CHAR_BUDGET,
  projectEditTool,
  projectNoteTool,
  projectReadTool,
  projectSearchTool,
  projectUpsertTool,
} from "./projects.js";

const APP_URL = "https://agent-os.example";
const PROJECT = "p-clips";
const AGENT = "librarian";

let root: string;
const savedEnv: Record<string, string | undefined> = {};

type ToolContext = Parameters<NonNullable<typeof projectUpsertTool.execute>>[1];

function context(agentSlug = AGENT): ToolContext {
  return {
    agent: { agentId: agentSlug },
    requestContext: { get: () => undefined },
  } as unknown as ToolContext;
}

function run<T>(execute: unknown, input: unknown): Promise<T> {
  return (execute as (i: unknown, c: ToolContext) => Promise<T>)(input, context());
}

type WriteOut = { project_id: string; path: string; hash: string; created: boolean; url: string | null };
type SearchOut = { results: { project_id: string; path: string; url: string | null }[] };

before(async () => {
  root = await mkdtemp(join(tmpdir(), "project-tools-"));
  await mkdir(join(root, "data"), { recursive: true });
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "tenant-1";
  process.env.FUNFO_GATEWAY_SECRET = "gateway-secret";
  process.env.APP_URL = APP_URL;
  await getProjectIndexStore(root).syncAgentMembership(AGENT, [
    { projectId: PROJECT, role: "contributor" },
  ]);
});

after(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

describe("project_upsert result", () => {
  it("previews the first sheet of a styled Page after creation, an exact edit and a sheet edit", async () => {
    const path = "pages/commuter-campaign.html";
    const template = (name: string) => readFile(
      new URL(`../../default-skills/project-authoring/assets/${name}.html`, import.meta.url), "utf8",
    );
    const [brief, launch] = await Promise.all([template("brief"), template("launch")]);
    const store = getProjectIndexStore(root);
    const card = async (): Promise<TreeEntry | undefined> => {
      const { entries } = await store.tree(PROJECT);
      return entries.find(entry => entry.path === "pages")?.children?.find(entry => entry.path === path);
    };
    const saved = await run<WriteOut>(projectUpsertTool.execute, {
      path, frontmatter: { type: "Guide", title: "Commuter campaign", page_accent: "azure" }, body: brief + launch,
    });
    assert.equal(saved.created, true);
    assert.match((await card())?.excerpt ?? "", /^Show commuters/);

    const edited = await run<WriteOut>(projectEditTool.execute, {
      path, expected_hash: saved.hash, old_text: "Show commuters", new_text: "Show train passengers",
    });
    assert.match((await card())?.excerpt ?? "", /^Show train passengers/);
    await run(projectEditTool.execute, {
      path, expected_hash: edited.hash, section: "brief",
      new_text: "<p hidden>Draft</p><p>Test with <strong>24</strong> commuters &amp; compare results.</p>",
    });
    assert.equal((await card())?.excerpt, "Test with 24 commuters & compare results.");
    const page = await store.readIn(PROJECT, path);
    assert.ok(page);
    assert.ok(page.body.endsWith(launch));
    assert.equal(page.frontmatter.page_accent, "azure");
    assert.deepEqual(page.sheets?.map(sheet => sheet.orientation), ["portrait", "landscape"]);
  });

  it("reads a searchable HTML sheet, then edits its source by stable ID", async () => {
    const path = "pages/handbook.html";
    const body = '<section data-sheet="opening">Open at 8</section><section data-sheet="sales" data-orientation="landscape">Review sales</section>';
    const saved = await run<WriteOut>(projectUpsertTool.execute, { path, frontmatter: { type: "Page", title: "Handbook" }, body });
    assert.equal(saved.url, APP_URL + "/projects/" + PROJECT + "/pages/" + path);
    const page = await run<ReadOut>(projectReadTool.execute, { path, section: "opening" });
    assert.match(page.text, /Open at 8/);
    assert.doesNotMatch(page.text, /sales|section/);
    assert.deepEqual(page.outline.map(item => item.heading), ["opening", "sales"]);
    const source = await run<ReadOut>(projectReadTool.execute, { path, source: true });
    assert.equal(source.text, body);
    await run(projectEditTool.execute, { path, section: "opening", new_text: "Open at 9", expected_hash: page.hash });
    assert.equal((await run<ReadOut>(projectReadTool.execute, { path, source: true })).text, body.replace("8", "9"));
  });

  it("names the Project it resolved and returns a link to the Page", async () => {
    const out = await run<WriteOut>(projectUpsertTool.execute, {
      // No `project_id`: the one-Project case, where the agent could not
      // otherwise say where the Page landed.
      path: "pages/clip-2026-08-26-slack-code.md",
      frontmatter: { type: "Page", title: "Slack Code" },
      body: "Salesforce's Slack Code.",
    });
    assert.equal(out.project_id, PROJECT);
    assert.equal(out.created, true);
    assert.equal(
      out.url,
      `${APP_URL}/projects/${PROJECT}/pages/pages/clip-2026-08-26-slack-code.md`,
    );
  });

  it("returns null rather than a guessed link when no app URL is configured", async () => {
    delete process.env.APP_URL;
    try {
      const out = await run<WriteOut>(projectUpsertTool.execute, {
        path: "pages/no-app-url.md",
        frontmatter: { type: "Page", title: "No app url" },
        body: "Filed on an agent computer with no app URL.",
      });
      assert.equal(out.url, null);
      assert.equal(out.project_id, PROJECT);
    } finally {
      process.env.APP_URL = APP_URL;
    }
  });
});

describe("project_search results", () => {
  it("carries a link per hit, so an existing Page can be handed over too", async () => {
    const out = await run<SearchOut>(projectSearchTool.execute, { query: "Slack Code" });
    const hit = out.results.find((r) => r.path === "pages/clip-2026-08-26-slack-code.md");
    assert.ok(hit, "expected the filed Page among the hits");
    assert.equal(
      hit.url,
      `${APP_URL}/projects/${PROJECT}/pages/pages/clip-2026-08-26-slack-code.md`,
    );
  });
});

type ReadOut = {
  project_id: string;
  hash: string;
  text: string;
  outline: { heading: string; line: number }[];
  from_line: number;
  to_line: number;
  total_lines: number;
  more: boolean;
  links_to: { path: string }[];
  linked_from: { path: string }[];
  url: string | null;
};

describe("reading a Page, then changing it", () => {
  const SECTIONS = "## Refunds\n\nWithin 30 days.\n\n## Shipping\n\nTwo days.";

  it("hands over the hash and outline, and that hash passes the edit", async () => {
    await run<WriteOut>(projectUpsertTool.execute, {
      path: "pages/policy.md",
      frontmatter: { type: "Page", title: "Policy" },
      body: SECTIONS,
    });
    const read = await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md" });
    assert.equal(read.project_id, PROJECT);
    assert.deepEqual(read.outline.map((h) => h.heading), ["Refunds", "Shipping"]);
    assert.equal(read.more, false);
    assert.equal(read.url, `${APP_URL}/projects/${PROJECT}/pages/pages/policy.md`);

    const edited = await run<WriteOut>(projectEditTool.execute, {
      path: "pages/policy.md",
      expected_hash: read.hash,
      section: "Refunds",
      new_text: "Within 14 days.",
    });
    assert.equal(edited.created, false);
    const again = await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md", section: "Refunds" });
    assert.equal(again.hash, edited.hash);
    assert.equal(again.text.trim(), "## Refunds\n\nWithin 14 days.");
  });

  it("refuses a stale hash and tells the agent nothing was written", async () => {
    await assert.rejects(
      run(projectEditTool.execute, {
        path: "pages/policy.md",
        expected_hash: "not-the-hash",
        old_text: "Two days.",
        new_text: "One day.",
      }),
      /modified since it was read/,
    );
    const read = await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md" });
    assert.ok(read.text.includes("Two days."));
  });

  it("refuses an edit that says nothing, or two things", async () => {
    const { hash } = await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md" });
    await assert.rejects(
      run(projectEditTool.execute, { path: "pages/policy.md", expected_hash: hash }),
      /Nothing to change/,
    );
    await assert.rejects(
      run(projectEditTool.execute, {
        path: "pages/policy.md",
        expected_hash: hash,
        old_text: "a",
        section: "Refunds",
        new_text: "b",
      }),
      /not both/,
    );
    await assert.rejects(
      run(projectEditTool.execute, { path: "pages/policy.md", expected_hash: hash, old_text: "Two days." }),
      /`new_text` is required/,
    );
  });

  it("refuses to replace a whole Page without its hash", async () => {
    await assert.rejects(
      run(projectUpsertTool.execute, {
        path: "pages/policy.md",
        frontmatter: { type: "Page" },
        body: "Everything is gone.",
      }),
      /already exists.*project_read/,
    );
  });

  it("reads a long Page in parts", async () => {
    const line = `${"x".repeat(99)}\n`;
    await run<WriteOut>(projectUpsertTool.execute, {
      path: "pages/long.md",
      frontmatter: { type: "Page", title: "Long" },
      body: line.repeat(300),
    });
    const first = await run<ReadOut>(projectReadTool.execute, { path: "pages/long.md" });
    assert.equal(first.more, true);
    assert.ok(first.text.length <= PAGE_READ_CHAR_BUDGET);
    const second = await run<ReadOut>(projectReadTool.execute, {
      path: "pages/long.md",
      from_line: first.to_line + 1,
    });
    assert.equal(second.from_line, first.to_line + 1);
    assert.equal(second.more, true);
    const last = await run<ReadOut>(projectReadTool.execute, {
      path: "pages/long.md",
      from_line: second.to_line + 1,
    });
    assert.equal(last.to_line, last.total_lines);
    assert.equal(last.more, false);
    assert.equal(`${first.text}\n${second.text}\n${last.text}`.trim(), line.repeat(300).trim());
  });

  it("shows the links in both directions", async () => {
    await run<WriteOut>(projectUpsertTool.execute, {
      path: "pages/linker.md",
      frontmatter: { type: "Page", title: "Linker" },
      body: "See [the policy](policy.md).",
    });
    const linker = await run<ReadOut>(projectReadTool.execute, { path: "pages/linker.md" });
    assert.deepEqual(linker.links_to.map((l) => l.path), ["pages/policy.md"]);
    const policy = await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md" });
    assert.deepEqual(policy.linked_from.map((l) => l.path), ["pages/linker.md"]);
  });

  it("adds a note without a hash", async () => {
    const out = await run<WriteOut>(projectNoteTool.execute, {
      path: "pages/policy.md",
      text: "The courier changed in May.",
    });
    assert.equal(out.created, false);
    const read = await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md", section: "Notes" });
    assert.match(read.text, new RegExp(`\\(${AGENT}\\): The courier changed in May\\.`));
  });

  describe("signing a note", () => {
    const noteAs = (values: Record<string, string>, text: string) =>
      (projectNoteTool.execute as (i: unknown, c: ToolContext) => Promise<WriteOut>)(
        { path: "pages/policy.md", text },
        {
          agent: { agentId: AGENT },
          requestContext: { get: (key: string) => values[key] },
        } as unknown as ToolContext,
      );
    const notes = async () =>
      (await run<ReadOut>(projectReadTool.execute, { path: "pages/policy.md", section: "Notes" })).text;

    it("signs with the agent's name, not its slug", async () => {
      await noteAs({ agent_slug: AGENT, agent_name: "プロジェクトマネージャー" }, "Signed by name.");
      assert.match(await notes(), /\(プロジェクトマネージャー\): Signed by name\./);
    });

    it("keeps the slug on the version, so renaming an agent can't lose who wrote it", async () => {
      await noteAs({ agent_slug: AGENT, agent_name: "Renamed later" }, "Versioned by slug.");
      const versions = await getProjectIndexStore(root).pageHistoryIn(PROJECT, "pages/policy.md");
      assert.equal(versions[0]?.actor, AGENT);
    });

    it("won't sign with another agent's name", async () => {
      await noteAs({ agent_slug: "someone-else", agent_name: "Someone Else" }, "Not theirs.");
      const text = await notes();
      assert.ok(!text.includes("Someone Else"));
      assert.match(text, new RegExp(`\\(${AGENT}\\): Not theirs\\.`));
    });

    it("falls back to the slug for a blank name, and folds a name to one line", async () => {
      await noteAs({ agent_slug: AGENT, agent_name: "   " }, "Blank name.");
      await noteAs({ agent_slug: AGENT, agent_name: "Two\nlines" }, "Folded name.");
      const text = await notes();
      assert.match(text, new RegExp(`\\(${AGENT}\\): Blank name\\.`));
      assert.match(text, /\(Two lines\): Folded name\./);
    });
  });

  it("uses the Project the turn is inside when no id is given", async () => {
    const store = getProjectIndexStore(root);
    await store.syncAgentMembership("two-projects", [
      { projectId: PROJECT, role: "viewer" },
      { projectId: "p-second", role: "viewer" },
    ]);
    const call = (project?: string) =>
      (projectReadTool.execute as (i: unknown, c: ToolContext) => Promise<ReadOut>)(
        { path: "pages/policy.md" },
        {
          agent: { agentId: "two-projects" },
          requestContext: { get: (key: string) => (key === "project_id" ? project : undefined) },
        } as unknown as ToolContext,
      );
    await assert.rejects(call(), /multiple Projects/);
    assert.equal((await call(PROJECT)).project_id, PROJECT);
    // The turn's id is a default, not a grant.
    await assert.rejects(call("p-not-mine"), /not a member/);
  });
});
