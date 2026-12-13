import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import { parseDefaultSkillMd } from "./skill-bootstrap.js";
import { renderSkillMarkdown, unquoteFrontmatterScalar } from "./skill-editor.js";

const DEFAULT_SKILLS_DIR = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "..",
  "default-skills",
);

function frontmatterOf(markdown: string): Record<string, unknown> {
  const match = markdown.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(match, "rendered SKILL.md has a frontmatter block");
  return parseYaml(match![1]!) as Record<string, unknown>;
}

describe("skill frontmatter round-trip", () => {
  it("survives a description containing colons and escaped quotes", () => {
    // The exact shape that broke the new-agent skill: a quoted description
    // whose text contains `: "..."`. Parsed → stored → re-rendered, the
    // materialized SKILL.md must stay valid YAML with the text intact.
    const description =
      'Stand up a NEW agent. Use when the user says: "create an agent that handles invoices", or describes a recurring job.';
    const source = renderSkillMarkdown({
      name: "new-agent",
      description,
      body: "# Standing up a new agent",
    });
    const parsed = parseDefaultSkillMd(source, "new-agent");
    assert.equal(parsed.description, description);
    assert.ok(!parsed.description.includes('\\"'), "no escape residue");

    const rematerialized = renderSkillMarkdown({
      name: "new-agent",
      description: parsed.description,
      body: parsed.instructions,
    });
    assert.equal(frontmatterOf(rematerialized).description, description);
  });

  it("every baked default skill parses clean and re-renders as valid YAML", async () => {
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(DEFAULT_SKILLS_DIR, { withFileTypes: true });
    let checked = 0;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const raw = await readFile(
        resolve(DEFAULT_SKILLS_DIR, entry.name, "SKILL.md"),
        "utf8",
      ).catch(() => null);
      if (raw == null) continue;
      checked += 1;
      const { description } = parseDefaultSkillMd(raw, entry.name);
      assert.ok(
        !description.includes('\\"'),
        `${entry.name}: stored description keeps \\" escape residue`,
      );
      const rendered = renderSkillMarkdown({
        name: entry.name,
        description,
        body: "body",
      });
      assert.equal(
        frontmatterOf(rendered).description,
        description,
        `${entry.name}: description does not round-trip through YAML`,
      );
    }
    assert.ok(checked > 0, "no default skills found to check");
  });

  it("unquoteFrontmatterScalar handles quoted, single-quoted, and plain values", () => {
    assert.equal(unquoteFrontmatterScalar('"say: \\"hi\\""'), 'say: "hi"');
    assert.equal(unquoteFrontmatterScalar("'plain quoted'"), "plain quoted");
    assert.equal(unquoteFrontmatterScalar("no quotes at all"), "no quotes at all");
    // Malformed escapes fall back to the legacy strip instead of throwing.
    assert.equal(unquoteFrontmatterScalar('"broken \\x escape"'), "broken \\x escape");
  });
});
