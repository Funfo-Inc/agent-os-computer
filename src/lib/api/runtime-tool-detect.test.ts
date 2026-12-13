import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { BUILT_IN_CLI_ROOT, scriptToolDetectScript } from "./runtime-tool-scripts";

// The probe runs in bash with the bare PATH a control-plane command gets on an
// agent computer (no /opt/agent-os/cli/bin), against a fake volume and a fake
// built-in folder. The detect commands are the catalog's own text.

const dir = mkdtempSync(join(tmpdir(), "cli-detect-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const volume = join(dir, "home-mastra");
const builtIn = join(dir, "opt-agent-os-cli");

function fakeCli(root: string, name: string, version: string) {
  mkdirSync(join(root, "bin"), { recursive: true });
  const path = join(root, "bin", name);
  writeFileSync(path, `#!/bin/sh\necho "${name} ${version}"\n`);
  chmodSync(path, 0o755);
}

// Only these variables, so the real PATH never leaks in (the cast: Next's types
// make NODE_ENV required on ProcessEnv).
const bareEnv = (extra: Record<string, string> = {}) =>
  ({ PATH: "/usr/bin:/bin", ...extra }) as unknown as NodeJS.ProcessEnv;

const detect = (bin: string) => `PATH="\${MASTRA_ROOT:-/home/mastra}/bin:$PATH" command -v ${bin}`;
const tools = [
  { key: "codex", detectCommand: detect("codex"), versionCommand: "codex --version" },
  { key: "lark-cli", detectCommand: detect("lark-cli"), versionCommand: "lark-cli --version" },
  { key: "gws-cli", detectCommand: detect("gws") },
];

function probe(builtInRoot: string) {
  const result = spawnSync("bash", ["-c", scriptToolDetectScript(tools, builtInRoot)], {
    env: bareEnv({ MASTRA_ROOT: volume }),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split("\n");
}

const hasTimeout = spawnSync("bash", ["-c", "command -v timeout"], { env: bareEnv() }).status === 0;

fakeCli(builtIn, "codex", "0.172.0");
fakeCli(volume, "lark-cli", "1.0.0");

test("the built-in folder is the image's own", () => {
  assert.equal(BUILT_IN_CLI_ROOT, "/opt/agent-os/cli");
});

test("a CLI only the image carries reads as installed", () => {
  const lines = probe(builtIn);
  assert.ok(lines.includes("SCRIPT_DETECT_OK codex"), lines.join("\n"));
  assert.ok(lines.includes("SCRIPT_DETECT_OK lark-cli"), lines.join("\n"));
  assert.ok(lines.includes("SCRIPT_DETECT_MISSING gws-cli"), lines.join("\n"));
  assert.ok(lines.includes("SCRIPT_DETECT_DONE"));
  if (hasTimeout) assert.ok(lines.includes("SCRIPT_VERSION codex codex 0.172.0 "), lines.join("\n"));
});

test("without the built-in folder on PATH the same CLI reads as missing (the bug)", () => {
  const lines = probe(join(dir, "nowhere"));
  assert.ok(lines.includes("SCRIPT_DETECT_MISSING codex"), lines.join("\n"));
  assert.ok(lines.includes("SCRIPT_DETECT_OK lark-cli"), lines.join("\n"));
});

test("a copy installed on the volume comes before the built-in one", { skip: !hasTimeout && "needs timeout(1)" }, () => {
  fakeCli(volume, "codex", "0.200.0");
  const lines = probe(builtIn);
  assert.ok(lines.includes("SCRIPT_VERSION codex codex 0.200.0 "), lines.join("\n"));
});
