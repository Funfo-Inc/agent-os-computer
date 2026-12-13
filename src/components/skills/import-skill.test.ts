import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { uploadSkillFile } from "./import-skill";

const t = (text: string) => text;
const markdown = "---\nname: weekly-review\ndescription: Review the week\n---\n# Review\nRead references/guide.md.";

for (const filename of ["weekly-review.zip", "weekly-review.skill", "renamed.md"]) {
  test(`${filename} sends the whole archive to the bundle endpoint`, async () => {
    const bytes = zipSync({
      "weekly-review/SKILL.md": strToU8(markdown),
      "weekly-review/references/guide.md": strToU8("Guide"),
      "weekly-review/scripts/check.py": strToU8("print('ok')"),
    });
    const ref = await uploadSkillFile(new File([bytes], filename), async (url, init) => {
      assert.equal(url, "/api/agents/skills/bundle");
      assert.equal(init?.method, "POST");
      assert.ok(init?.body instanceof FormData);
      assert.equal(init.headers, undefined, "fetch must supply the multipart boundary");
      const sent = init.body.get("file");
      assert.ok(sent instanceof File);
      assert.ok(sent.name.endsWith(".zip"), "old computers derive the fallback id from a .zip filename");
      const sentBytes = new Uint8Array(await sent.arrayBuffer());
      assert.deepEqual(sentBytes, bytes, "keep scripts and references intact");
      assert.equal(Object.keys(unzipSync(sentBytes)).length, 3);
      return Response.json({ skill: { id: "weekly-review", path: "shared/skills/weekly-review" } }, { status: 201 });
    }, t);
    assert.equal(ref, "shared/skills/weekly-review");
  });
}

test("Markdown uses frontmatter metadata and sends only the instructions as its body", async () => {
  const ref = await uploadSkillFile(new File([markdown], "SKILL.md"), async (url, init) => {
    assert.equal(url, "/api/agents/skills");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      skillId: "weekly-review", description: "Review the week", instructions: "# Review\nRead references/guide.md.",
    });
    return Response.json({ skill: { id: "weekly-review" } }, { status: 201 });
  }, t);
  assert.equal(ref, "weekly-review");
});

test("a plain file without frontmatter derives its id from the filename, including legacy text .skill files", async () => {
  for (const name of ["Meeting Notes.md", "Meeting Notes.skill"]) {
    await uploadSkillFile(new File(["Write the notes."], name), async (_url, init) => {
      assert.equal(JSON.parse(String(init?.body)).skillId, "meeting-notes");
      return Response.json({ skill: { id: "meeting-notes" } });
    }, t);
  }
});

test("invalid inputs fail before an upload is sent", async () => {
  const cases: [File, RegExp][] = [
    [new File([], "SKILL.md"), /empty/],
    [new File([new Uint8Array(2 * 1024 * 1024 + 1)], "large.zip"), /too large/],
    [new File(["hello"], "notes.pdf"), /Choose a Markdown/],
    [new File(["\0binary"], "SKILL.md"), /binary/],
    [new File(["---\nname: empty\n---\n"], "SKILL.md"), /no instructions/],
  ];
  for (const [file, expected] of cases) {
    await assert.rejects(uploadSkillFile(file, async () => { assert.fail("must not upload"); }, t), expected);
  }
});

test("server validation and permission failures stay failures", async () => {
  const file = new File(["bad archive"], "bad.zip");
  await assert.rejects(uploadSkillFile(file, async () => Response.json({ error: "bundle missing SKILL.md at root" }, { status: 400 }), t), /missing SKILL.md/);
  await assert.rejects(uploadSkillFile(file, async () => Response.json({ error: "forbidden" }, { status: 403 }), t), /Only owners and admins/);
  await assert.rejects(uploadSkillFile(file, async () => new Response("Unavailable", { status: 502 }), t), /Couldn't upload/);
});
