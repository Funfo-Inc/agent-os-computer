import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

// `claude` reaches agents through two fronts that must say the same thing: the
// image's (apps/mastra-runtime/shims/claude, first on agent commands' PATH) and
// the copy the Claude Code install writes to the volume (bin/claude, for older
// images). Both are run here against a stand-in CLI that prints its environment.

const SHIM = readFileSync(resolve(process.cwd(), "apps/mastra-runtime/shims/claude"), "utf8");

// Read from the source rather than imported: runtime-tools.ts is server-only.
// The wrapper sits in a template literal, where `${` is written `\${`.
function installWrapper(): string {
  const source = readFileSync(resolve(process.cwd(), "src/lib/api/runtime-tools.ts"), "utf8");
  const match = /<<'CLAUDE_WRAPPER'\n([\s\S]*?)\nCLAUDE_WRAPPER\n/.exec(source);
  assert.ok(match, "the install script writes the bin/claude wrapper");
  assert.doesNotMatch(match[1], /(?<!\\)\$\{/, "no unescaped interpolation in the wrapper");
  return `${match[1].replaceAll("\\$", "$")}\n`;
}

const dir = mkdtempSync(join(tmpdir(), "claude-front-"));
after(() => rmSync(dir, { recursive: true, force: true }));

// MASTRA_ROOT layout both fronts expect: bin/claude next to opt/claude-code.
const realDir = join(dir, "opt/claude-code/node_modules/.bin");
mkdirSync(realDir, { recursive: true });
writeFileSync(join(realDir, "claude"), '#!/bin/sh\nenv\necho "ARGS $*"\n', { mode: 0o755 });
mkdirSync(join(dir, "bin"));
const fronts = {
  image: join(dir, "bin/claude-image-front"),
  install: join(dir, "bin/claude"),
};
writeFileSync(fronts.image, SHIM, { mode: 0o755 });
writeFileSync(fronts.install, installWrapper(), { mode: 0o755 });

function run(front: string, extraEnv: Record<string, string> = {}) {
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", MASTRA_ROOT: dir, ...extraEnv } as unknown as NodeJS.ProcessEnv;
  const out = spawnSync(front, ["-p", "hello"], { env, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const vars = new Map(
    out.stdout
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const),
  );
  return { vars, stdout: out.stdout };
}

for (const [name, front] of Object.entries(fronts)) {
  test(`${name} front: a print run's background work may run 3 hours`, () => {
    const { vars, stdout } = run(front);
    assert.equal(vars.get("CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"), String(3 * 60 * 60 * 1000));
    assert.equal(vars.get("DISABLE_AUTOUPDATER"), "1");
    assert.equal(vars.get("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"), "1");
    assert.match(stdout, /^ARGS -p hello$/m);
  });

  test(`${name} front: a ceiling already set is kept`, () => {
    const { vars } = run(front, { CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" });
    assert.equal(vars.get("CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"), "0");
  });
}
