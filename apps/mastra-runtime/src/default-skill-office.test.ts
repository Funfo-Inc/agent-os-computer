import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SKILLS = resolve(dirname(fileURLToPath(import.meta.url)), "..", "default-skills");
const OFFICE = ["xlsx", "docx", "pptx"] as const;

async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await filesUnder(path)));
    else out.push(path);
  }
  return out;
}

/**
 * The office skills' scripts are our own work (2026-11-27). Before that the
 * LibreOffice helper and the recalculation script were copies of another
 * vendor's proprietary skill files, which may not ship in a public download.
 */
describe("the office skills' scripts", () => {
  it("keep one LibreOffice helper, identical in the three skills", async () => {
    const copies = await Promise.all(
      OFFICE.map((skill) => readFile(resolve(SKILLS, skill, "scripts/office/libreoffice.py"), "utf8")),
    );
    assert.equal(copies[1], copies[0], "docx's helper differs from xlsx's");
    assert.equal(copies[2], copies[0], "pptx's helper differs from xlsx's");
  });

  it("no longer carry the copied helper, and nothing imports it", async () => {
    for (const skill of OFFICE) {
      const files = await filesUnder(resolve(SKILLS, skill));
      assert.ok(!files.some((file) => file.endsWith("/soffice.py")), `${skill} still ships soffice.py`);
      for (const file of files.filter((path) => path.endsWith(".py") || path.endsWith(".md"))) {
        const text = await readFile(file, "utf8");
        assert.doesNotMatch(text, /office\.soffice|get_soffice_env|soffice\.py/, `${file} still names the old helper`);
      }
    }
  });

  it("export to PDF through the helper", async () => {
    for (const skill of ["docx", "pptx"]) {
      const script = await readFile(resolve(SKILLS, skill, "scripts/to_pdf.py"), "utf8");
      assert.match(script, /from office\.libreoffice import LibreOfficeError, convert/);
    }
  });

  it("the spreadsheet guide teaches the statuses the recalculation script prints", async () => {
    const script = await readFile(resolve(SKILLS, "xlsx/scripts/recalc.py"), "utf8");
    const guide = await readFile(resolve(SKILLS, "xlsx/SKILL.md"), "utf8");
    for (const status of ["clean", "formula_errors", "failed"]) {
      assert.ok(script.includes(`"status": "${status}"`), `recalc.py never prints ${status}`);
      assert.ok(guide.includes(`\`${status}\``), `the guide does not explain ${status}`);
    }
    assert.ok(guide.includes("python3 skills/xlsx/scripts/recalc.py"), "the guide names the command");
    assert.ok(guide.includes("--check-only") && script.includes("--check-only"));
  });
});
