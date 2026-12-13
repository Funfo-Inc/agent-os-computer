import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  workspaceBrowseScript,
  type WorkspaceBrowseInput,
} from "./workspace-browse-script";
import type { BrowseResult } from "../files/browser-types";

const exec = promisify(execFile);
const base: WorkspaceBrowseInput = {
  agents: ["writer", "designer"],
  segments: ["me_example.com", "my-uuid"],
  query: "",
  sort: "name",
  offset: 0,
};

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), "agent-files-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function file(path: string, content = "output") {
    const full = join(root, "agents", path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  async function read(overrides: Partial<WorkspaceBrowseInput> = {}) {
    const { stdout } = await exec(
      "bash",
      ["-c", workspaceBrowseScript({ ...base, ...overrides })],
      {
        env: { ...process.env, MASTRA_ROOT: root },
        maxBuffer: 2 * 1024 * 1024,
      },
    );
    return JSON.parse(
      stdout
        .split("\n")
        .find((line) => line.startsWith("AGENT_FILES_JSON:"))!
        .slice("AGENT_FILES_JSON:".length),
    ) as BrowseResult;
  }
  return { root, file, read };
}

test("recent files are scoped before scanning; shared agents never reveal another member's folders", async (t) => {
  const f = await fixture(t);
  await f.file("writer/users/me_example.com/workspace/thread/report.md");
  await f.file("writer/users/my-uuid/workspace/old.md");
  await f.file("designer/users/me_example.com/workspace/image.png");
  await f.file("writer/reference/guide.md");
  await f.file("writer/users/other/workspace/private.txt");
  await f.file("writer/.config/token.json");
  await f.file("writer/skills/internal/SKILL.md");
  await f.file("secret-agent/users/me_example.com/workspace/hidden.md");
  const result = await f.read();
  assert.deepEqual(result.entries.map((e) => e.name).sort(), [
    "guide.md",
    "image.png",
    "old.md",
    "report.md",
  ]);
  assert.equal(result.partial, false);
  assert.ok(!JSON.stringify(result).includes("private.txt"));
  assert.ok(!JSON.stringify(result).includes("secret-agent"));
});

test("folder navigation is shallow and paginated even when a child has more than the old 1000-entry cap", async (t) => {
  const f = await fixture(t);
  await Promise.all(
    Array.from({ length: 1050 }, (_, i) =>
      f.file(
        `writer/users/me_example.com/workspace/output-${String(i).padStart(4, "0")}.txt`,
      ),
    ),
  );
  await f.file("writer/users/me_example.com/workspace/nested/deep.txt");
  const first = await f.read({
    agent: "writer",
    path: "users/me_example.com/workspace",
  });
  assert.equal(first.total, 1051);
  assert.equal(first.entries.length, 100);
  assert.equal(first.entries[0]?.type, "directory");
  assert.equal(first.nextOffset, 100);
  assert.equal(first.partial, false);
  const last = await f.read({
    agent: "writer",
    path: "users/me_example.com/workspace",
    offset: 1000,
  });
  assert.equal(last.entries.length, 51);
  assert.equal(last.nextOffset, null);
  assert.ok(last.entries.some((e) => e.name === "output-1049.txt"));
});

test("links to other users, other agents, or outside the volume are never listed or followed", async (t) => {
  const f = await fixture(t);
  await f.file("writer/users/me_example.com/workspace/safe.md");
  await f.file("writer/users/other/workspace/private.txt");
  const own = join(f.root, "agents/writer/users/me_example.com/workspace");
  await symlink("../../other/workspace", join(own, "borrowed"));
  await symlink(
    join(f.root, "agents/writer/users/other/workspace/private.txt"),
    join(own, "leaked.txt"),
  );
  await symlink("/tmp", join(own, "outside"));
  await symlink(join(f.root, "agents/writer"), join(f.root, "agents/designer"));
  const result = await f.read();
  assert.deepEqual(
    result.entries.map((e) => e.name),
    ["safe.md"],
  );
  const direct = await f.read({
    agent: "writer",
    path: "users/me_example.com/workspace/borrowed",
  });
  assert.deepEqual(direct.entries, []);
});

test("rejects sibling-user paths, traversal, and agents outside the authorized roster", async (t) => {
  const f = await fixture(t);
  for (const request of [
    { agent: "writer", path: "users/other/workspace" },
    {
      agent: "writer",
      path: "users/me_example.com/workspace/../../other/workspace",
    },
    { agent: "writer", path: "reference/../users/other/workspace" },
    { agent: "secret-agent", path: "" },
    { agents: ["../../etc"] },
  ])
    await assert.rejects(() => f.read(request));
});

test("root labels, Unicode filenames, shell metacharacters, search, and size sorting stay lossless", async (t) => {
  const f = await fixture(t);
  const odd = "売上 $(touch injected) `pwd`.csv";
  await f.file(`writer/users/me_example.com/workspace/${odd}`, "a".repeat(100));
  await f.file("writer/users/me_example.com/workspace/small.csv", "a");
  await f.file("writer/reference/guide.md");
  const roots = await f.read({ agent: "writer" });
  assert.deepEqual(roots.entries.map((e) => e.rootLabel).sort(), [
    "personal",
    "reference",
  ]);
  const sorted = await f.read({ sort: "size" });
  assert.equal(sorted.entries[0]?.name, odd);
  const searched = await f.read({ query: "売上 $(touch injected)" });
  assert.equal(searched.total, 1);
  assert.equal(searched.entries[0]?.name, odd);
  await f.file("writer/users/-me_example.com/workspace/email.md");
  const prefixedEmail = await f.read({ segments: ["-me_example.com"] });
  assert.ok(prefixedEmail.entries.some((e) => e.name === "email.md"));
});
