/**
 * A skill's files, against real LibSQL storage and MastraEditor, checked the
 * way an agent meets them: in the copy laid down in its skills folder.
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
  listEditorSkillVersions,
  materializeAttachedSkillsForAgent,
  publishEditorSkillBundle,
  upsertEditorSkill,
} from "./skill-editor.js";
import {
  editEditorSkillFile,
  listEditorSkillFiles,
  readEditorSkillFile,
  replaceOnce,
  SkillFileError,
} from "./skill-files.js";

type State = Parameters<typeof upsertEditorSkill>[0];

const roots: string[] = [];
after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

async function realState(): Promise<{ state: State; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "skill-files-"));
  roots.push(root);
  await mkdir(join(root, "data"), { recursive: true });
  const storage = new LibSQLStore({ id: "skill-files-test", url: `file:${root}/data/mastra.db` });
  const editor = new MastraEditor();
  new Mastra({ agents: {}, storage, editor });
  return { state: { env: { root }, editor, storage } as unknown as State, root };
}

/** What the agent `support` finds in its own copy of the skill. */
async function agentCopy(state: State, root: string, skillId: string) {
  await materializeAttachedSkillsForAgent(state, "support", [skillId]);
  const dir = join(root, "agents", "support", "skills", skillId);
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
  return { files, read: (path: string) => readFile(join(dir, path), "utf8") };
}

const enc = (text: string) => new TextEncoder().encode(text);

const NOTIFY = [
  'CHAT_ID = "oc_old"',
  "",
  "def send(text):",
  '    print("send", CHAT_ID, text)',
  "",
].join("\n");

async function bundledSkill(state: State) {
  await publishEditorSkillBundle(state, {
    skillId: "handoff",
    files: [
      {
        path: "SKILL.md",
        data: enc('---\nname: handoff\nversion: 3\ndescription: "Hand a chat to staff."\n---\n\n# handoff\n\nRun the script.\n'),
      },
      { path: "scripts/notify.py", data: enc(NOTIFY) },
      { path: "references/reasons.md", data: enc("# reasons\n") },
    ],
  });
}

async function refusal(run: () => Promise<unknown>): Promise<SkillFileError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof SkillFileError, `expected a SkillFileError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected a refusal");
}

test("a script added to a text-only skill reaches the agent, and the skill keeps its body and description", async () => {
  const { state, root } = await realState();
  await upsertEditorSkill(state, {
    skillId: "daily-report",
    description: "Use when a store sends its daily report.",
    instructions: "# Daily report\n\nRun scripts/check.py.",
  });

  const result = await editEditorSkillFile(state, {
    skillId: "daily-report",
    path: "scripts/check.py",
    newText: 'print("ok")\n',
  });
  assert.equal(result.action, "created");
  assert.equal(result.bytes, 12);
  assert.equal(result.resolved.description, "Use when a store sends its daily report.");

  const copy = await agentCopy(state, root, "daily-report");
  assert.deepEqual(copy.files, ["SKILL.md", "scripts/check.py"]);
  assert.equal(await copy.read("scripts/check.py"), 'print("ok")\n');
  const skillMd = await copy.read("SKILL.md");
  assert.match(skillMd, /^description: "Use when a store sends its daily report\."$/m);
  assert.match(skillMd, /Run scripts\/check\.py\./);

  // The body is still what skill_upsert and skill_history show.
  assert.equal(
    (await readEditorSkillFile(state, "daily-report", "SKILL.md")).content,
    "# Daily report\n\nRun scripts/check.py.",
  );
  assert.equal((await listEditorSkillVersions(state, "daily-report")).length, 2);
});

test("an edit changes the one place it names and carries every other file over", async () => {
  const { state, root } = await realState();
  await bundledSkill(state);

  const result = await editEditorSkillFile(state, {
    skillId: "handoff",
    path: "scripts/notify.py",
    oldText: 'CHAT_ID = "oc_old"',
    newText: 'CHAT_ID = "oc_new"',
  });
  assert.equal(result.action, "edited");

  const copy = await agentCopy(state, root, "handoff");
  assert.deepEqual(copy.files, ["SKILL.md", "references/reasons.md", "scripts/notify.py"]);
  assert.equal(await copy.read("scripts/notify.py"), NOTIFY.replace("oc_old", "oc_new"));
  assert.equal(await copy.read("references/reasons.md"), "# reasons\n");
  assert.match(await copy.read("SKILL.md"), /^version: 3$/m, "SKILL.md is carried over as stored");
});

test("old_text must match exactly one place", async () => {
  const { state } = await realState();
  await bundledSkill(state);
  const versionsBefore = (await listEditorSkillVersions(state, "handoff")).length;
  const edit = (oldText: string) =>
    editEditorSkillFile(state, { skillId: "handoff", path: "scripts/notify.py", oldText, newText: "x" });

  assert.match((await refusal(() => edit("CHAT_ID = 'oc_old'"))).message, /was not found/);
  assert.match((await refusal(() => edit("CHAT_ID"))).message, /matches 2 places/);
  assert.equal(
    (await listEditorSkillVersions(state, "handoff")).length,
    versionsBefore,
    "a refusal saves no version",
  );
});

test("replaceOnce leaves `$` alone and follows a file's Windows line endings", () => {
  assert.equal(replaceOnce("cost = 1", "1", "$&$1", "f.py"), "cost = $&$1");
  assert.equal(replaceOnce("a\r\nb\r\nc\r\n", "a\nb", "a\nB", "f.py"), "a\r\nB\r\nc\r\n");
  assert.throws(() => replaceOnce("same", "same", "same", "f.py"), /nothing was changed/);
});

test("an existing file is replaced whole only on overwrite, and deleted only on delete", async () => {
  const { state, root } = await realState();
  await bundledSkill(state);
  const path = "references/reasons.md";

  assert.match(
    (await refusal(() => editEditorSkillFile(state, { skillId: "handoff", path, newText: "# new\n" }))).message,
    /already exists/,
  );
  const replaced = await editEditorSkillFile(state, { skillId: "handoff", path, newText: "# new\n", overwrite: true });
  assert.equal(replaced.action, "replaced");
  assert.equal(await (await agentCopy(state, root, "handoff")).read(path), "# new\n");

  const deleted = await editEditorSkillFile(state, { skillId: "handoff", path, delete: true });
  assert.equal(deleted.action, "deleted");
  assert.deepEqual((await agentCopy(state, root, "handoff")).files, ["SKILL.md", "scripts/notify.py"]);
  assert.equal(
    (await refusal(() => editEditorSkillFile(state, { skillId: "handoff", path, delete: true }))).status,
    404,
  );
});

test("SKILL.md is edited as the body: the frontmatter and the other files stay", async () => {
  const { state, root } = await realState();
  await bundledSkill(state);

  await editEditorSkillFile(state, {
    skillId: "handoff",
    path: "SKILL.md",
    oldText: "Run the script.",
    newText: "Run scripts/notify.py with --send.",
  });
  const copy = await agentCopy(state, root, "handoff");
  const skillMd = await copy.read("SKILL.md");
  assert.match(skillMd, /Run scripts\/notify\.py with --send\./);
  assert.match(skillMd, /^description: "Hand a chat to staff\."$/m);
  assert.match(skillMd, /^version: 3$/m);
  assert.deepEqual(copy.files, ["SKILL.md", "references/reasons.md", "scripts/notify.py"]);

  // The name and description are not text this edit can reach.
  assert.match(
    (
      await refusal(() =>
        editEditorSkillFile(state, { skillId: "handoff", path: "SKILL.md", oldText: "Hand a chat to staff.", newText: "x" }),
      )
    ).message,
    /was not found/,
  );
  assert.match(
    (await refusal(() => editEditorSkillFile(state, { skillId: "handoff", path: "SKILL.md", delete: true }))).message,
    /can't be deleted/,
  );
  assert.match(
    (await refusal(() => editEditorSkillFile(state, { skillId: "handoff", path: "skill.md", newText: "# all new" }))).message,
    /skill_upsert/,
  );
});

test("a new file must be a text type, inside the skill, and not a second spelling of one that exists", async () => {
  const { state } = await realState();
  await bundledSkill(state);
  const create = (path: string) => editEditorSkillFile(state, { skillId: "handoff", path, newText: "x" });

  assert.match((await refusal(() => create("bin/tool.exe"))).message, /can't hold a \.exe/);
  assert.match((await refusal(() => create("scripts/run"))).message, /no extension/);
  assert.match((await refusal(() => create("../other/notify.py"))).message, /not a usable path/);
  assert.match((await refusal(() => create("scripts/Notify.py"))).message, /only by letter case/);
  assert.match((await refusal(() => create(".history/x.md"))).message, /not a usable path/);
  assert.equal((await refusal(() => create("x.md").then(() => readEditorSkillFile(state, "nope", "x.md")))).status, 404);
});

test("the listing names every file, SKILL.md first, and a read returns the stored text", async () => {
  const { state } = await realState();
  await bundledSkill(state);

  const listing = await listEditorSkillFiles(state, "handoff");
  assert.deepEqual(
    listing?.files.map((file) => file.path),
    ["SKILL.md", "references/reasons.md", "scripts/notify.py"],
  );
  assert.equal(listing?.files.find((file) => file.path === "scripts/notify.py")?.bytes, enc(NOTIFY).byteLength);
  assert.equal((await readEditorSkillFile(state, "handoff", "scripts/notify.py")).content, NOTIFY);
  assert.equal((await readEditorSkillFile(state, "handoff", "SKILL.md")).content, "# handoff\n\nRun the script.");
  assert.equal(await listEditorSkillFiles(state, "no-such-skill"), null);
});
