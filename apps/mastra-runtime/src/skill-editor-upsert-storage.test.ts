/**
 * `upsertEditorSkill` (what `skill_upsert` and the skill editor save call)
 * against real LibSQL storage + MastraEditor, then materialized the way an
 * attached agent's copy is written. Two regressions:
 *
 *  - an omitted description used to overwrite the stored one with the
 *    `<id> skill` placeholder;
 *  - on a multi-file skill, `editor.skill.update()` copies the file tree
 *    (old SKILL.md blob included) into the new version, so the agent kept
 *    reading the OLD body while the library showed the new one.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { Mastra } from "@mastra/core/mastra";
import { MastraEditor } from "@mastra/editor";
import { LibSQLStore } from "@mastra/libsql";

import {
  materializeAttachedSkillsForAgent,
  publishEditorSkillBundle,
  rewriteSkillMarkdown,
  upsertEditorSkill,
} from "./skill-editor.js";

type State = Parameters<typeof upsertEditorSkill>[0];

const roots: string[] = [];
after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

async function realState(): Promise<{ state: State; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "skill-upsert-storage-"));
  roots.push(root);
  await mkdir(join(root, "data"), { recursive: true });
  const storage = new LibSQLStore({ id: "skill-upsert-test", url: `file:${root}/data/mastra.db` });
  const editor = new MastraEditor();
  new Mastra({ agents: {}, storage, editor });
  return { state: { env: { root }, editor, storage } as unknown as State, root };
}

async function agentCopy(root: string, slug: string, skillId: string) {
  const dir = join(root, "agents", slug, "skills", skillId);
  const files = (await readdir(dir, { recursive: true })).map(String).sort();
  const skillMd = await readFile(join(dir, "SKILL.md"), "utf8");
  return { files, skillMd };
}

const enc = (text: string) => new TextEncoder().encode(text);

test("an upsert without a description keeps the stored one", async () => {
  const { state } = await realState();
  await upsertEditorSkill(state, {
    skillId: "daily-report",
    description: "Use when a store sends its daily report.",
    instructions: "# v1",
  });
  const updated = await upsertEditorSkill(state, { skillId: "daily-report", instructions: "# v2" });
  assert.equal(updated.description, "Use when a store sends its daily report.");
  assert.equal(updated.instructions, "# v2");

  const renamed = await upsertEditorSkill(state, {
    skillId: "daily-report",
    description: "New trigger text.",
    instructions: "# v3",
  });
  assert.equal(renamed.description, "New trigger text.");
});

test("a brand-new skill without a description still gets the placeholder", async () => {
  const { state } = await realState();
  const created = await upsertEditorSkill(state, { skillId: "fresh", instructions: "# body" });
  assert.equal(created.description, "fresh skill");
});

test("a text upsert on a multi-file skill reaches the agent's copy and keeps the other files", async () => {
  const { state, root } = await realState();
  await publishEditorSkillBundle(state, {
    skillId: "lark-base",
    files: [
      {
        path: "SKILL.md",
        data: enc(
          '---\nname: lark-base\nversion: 1.2.3\ndescription: "Base operations."\n---\n\n# base\n\nOLD BODY\n',
        ),
      },
      { path: "references/field-guide.md", data: enc("# field guide\n") },
    ],
  });
  await materializeAttachedSkillsForAgent(state, "agent-x", ["lark-base"]);
  assert.match((await agentCopy(root, "agent-x", "lark-base")).skillMd, /OLD BODY/);

  const updated = await upsertEditorSkill(state, {
    skillId: "lark-base",
    instructions: "# base\n\nNEW BODY",
  });
  assert.equal(updated.instructions?.trim(), "# base\n\nNEW BODY");
  assert.equal(updated.description, "Base operations.");

  await materializeAttachedSkillsForAgent(state, "agent-x", ["lark-base"]);
  const copy = await agentCopy(root, "agent-x", "lark-base");
  assert.match(copy.skillMd, /NEW BODY/);
  assert.doesNotMatch(copy.skillMd, /OLD BODY/);
  assert.match(copy.skillMd, /^version: 1\.2\.3$/m, "other frontmatter keys survive");
  assert.ok(copy.files.includes("references/field-guide.md"), "reference files survive");

  const described = await upsertEditorSkill(state, {
    skillId: "lark-base",
    description: "Base: records, fields, views.",
    instructions: "# base\n\nNEWER BODY",
  });
  assert.equal(described.description, "Base: records, fields, views.");
  await materializeAttachedSkillsForAgent(state, "agent-x", ["lark-base"]);
  const second = await agentCopy(root, "agent-x", "lark-base");
  assert.match(second.skillMd, /^description: "Base: records, fields, views\."$/m);
  assert.match(second.skillMd, /NEWER BODY/);
});

test("rewriteSkillMarkdown swaps the body and a block-scalar description", () => {
  const raw = "---\nname: x\ndescription: >\n  line one\n  line two\nversion: 2\n---\n\nold body\n";
  assert.equal(
    rewriteSkillMarkdown(raw, { description: "one line", instructions: "new body" }),
    '---\nname: x\ndescription: "one line"\nversion: 2\n---\n\nnew body\n',
  );
  assert.equal(
    rewriteSkillMarkdown(raw, { description: null, instructions: "new body" }),
    "---\nname: x\ndescription: >\n  line one\n  line two\nversion: 2\n---\n\nnew body\n",
  );
});
