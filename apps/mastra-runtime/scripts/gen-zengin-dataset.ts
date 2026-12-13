/**
 * Regenerate the bundled zengin-code dataset for the `zengin` default skill.
 *
 *   pnpm --dir apps/mastra-runtime exec tsx scripts/gen-zengin-dataset.ts
 *
 * Pulls the public zengin-code source (bank + branch master:
 * https://github.com/zengin-code/source-data) and writes two compact, flat,
 * plain (uncompressed) CSVs into the skill's reference folder:
 *
 *   default-skills/zengin/references/zengin-code/banks.csv     (code,name,kana)
 *   default-skills/zengin/references/zengin-code/branches.csv  (bank_code,code,name,kana)
 *
 * NOT gzipped: the skill-publish pipeline mis-classifies a `.gz` extension as a
 * text file and utf-8-round-trips it, corrupting the binary gzip bytes. Plain
 * CSV is already valid UTF-8 and survives publish + materialization intact.
 *
 * These are read-only baked data — `scripts/zengin_lookup.py` reads them by path
 * at runtime. Run this ONLY to refresh the data (bank/branch codes change rarely);
 * it is not part of the container runtime. Requires `curl` + `tar` on PATH and
 * outbound network access to codeload.github.com.
 *
 * Re-run after a refresh ships a NEW runtime image (default-skills/** is baked
 * into the image; see docs/mastra-runtime-release.md).
 */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_TARBALL =
  "https://codeload.github.com/zengin-code/source-data/tar.gz/refs/heads/master";

const RUNTIME_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = resolve(
  RUNTIME_DIR,
  "default-skills/zengin/references/zengin-code",
);

type Entry = { code: string; name: string; kana: string };

/** RFC4180 CSV field escaping. */
function csvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

async function main() {
  const work = await mkdtemp(join(tmpdir(), "zengin-src-"));
  try {
    const tarball = join(work, "src.tar.gz");
    console.log("downloading zengin-code source…");
    execFileSync("curl", ["-sSL", "--max-time", "120", "-o", tarball, SOURCE_TARBALL]);
    execFileSync("tar", ["xzf", tarball, "-C", work]);

    // The tarball extracts to source-data-<ref>/.
    const root = (await readdir(work)).find((n) => n.startsWith("source-data-"));
    if (!root) throw new Error("could not find extracted source-data-* directory");
    const dataDir = join(work, root, "data");

    // Banks: data/banks.json — { "0001": { code, name, kana, ... }, ... }
    const banks = JSON.parse(
      await readFile(join(dataDir, "banks.json"), "utf8"),
    ) as Record<string, Entry>;
    const bankRows = Object.values(banks)
      .map((b) => [b.code, b.name, b.kana])
      .sort((a, b) => a[0]!.localeCompare(b[0]!));

    // Branches: data/branches/<bankcode>.json — { "001": { code, name, kana }, ... }
    const branchDir = join(dataDir, "branches");
    const branchFiles = (await readdir(branchDir)).filter((n) => n.endsWith(".json"));
    const branchRows: string[][] = [];
    for (const file of branchFiles) {
      const bankCode = file.replace(/\.json$/, "");
      const branches = JSON.parse(
        await readFile(join(branchDir, file), "utf8"),
      ) as Record<string, Entry>;
      for (const br of Object.values(branches)) {
        branchRows.push([bankCode, br.code, br.name, br.kana]);
      }
    }
    branchRows.sort(
      (a, b) => a[0]!.localeCompare(b[0]!) || a[1]!.localeCompare(b[1]!),
    );

    const banksCsv = ["code,name,kana", ...bankRows.map((r) => r.map(csvField).join(","))].join("\n") + "\n";
    const branchesCsv =
      ["bank_code,code,name,kana", ...branchRows.map((r) => r.map(csvField).join(","))].join("\n") + "\n";

    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(join(OUT_DIR, "banks.csv"), banksCsv, "utf8");
    await writeFile(join(OUT_DIR, "branches.csv"), branchesCsv, "utf8");

    console.log(
      `wrote ${bankRows.length} banks + ${branchRows.length} branches to ${OUT_DIR}`,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
