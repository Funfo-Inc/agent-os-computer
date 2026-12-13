import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  CLI_TOKEN_LANES,
  CLI_TOKEN_SWEEP_MARKER,
  cliTokenSweepScript,
  isCliTokenLane,
  normalizeCliToken,
} from "./cli-token-auth-parse";

const runtimeSource = (path: string) =>
  readFileSync(join(process.cwd(), "apps/mastra-runtime/src", path), "utf8");

test("connect accepts exactly what the runtime's pull tool will stage", () => {
  // The runtime is a separate package, so the shapes are declared twice; a
  // token the card accepts but the tool refuses would read as connected and
  // fail on the agent's first command.
  const tool = runtimeSource("tools/cli-token-auth.ts");
  for (const spec of Object.values(CLI_TOKEN_LANES)) {
    assert.ok(
      tool.includes(`pattern: /${spec.pattern.source}/,`),
      `${spec.lane}: runtime pattern differs from ${spec.pattern}`,
    );
    assert.ok(tool.includes(`secretKey: "${spec.secretKey}"`), `${spec.lane}: secret key differs`);
  }
});

test("the sweep deletes the same home the runtime stages into", () => {
  const config = runtimeSource("config.ts");
  for (const spec of Object.values(CLI_TOKEN_LANES)) {
    assert.ok(config.includes(`join(root, "agents", slug, ".config", "${spec.homeDir}")`));
    const script = cliTokenSweepScript(spec.lane, "deploy-bot");
    assert.match(script, new RegExp(`/agents/deploy-bot/\\.config/${spec.homeDir}"`));
    assert.match(script, new RegExp(`echo ${CLI_TOKEN_SWEEP_MARKER}$`));
  }
});

test("the sweep refuses a slug that could escape into the shell", () => {
  assert.throws(() => cliTokenSweepScript("vercel", "a; rm -rf /"), /invalid agent slug/);
  assert.throws(() => cliTokenSweepScript("supabase", "../other"), /invalid agent slug/);
});

test("a pasted token is trimmed, and anything else is refused", () => {
  const supabase = `sbp_${"0123456789abcdef".repeat(2)}`;
  assert.equal(normalizeCliToken("supabase", `  ${supabase}\n`), supabase);
  assert.equal(normalizeCliToken("supabase", "0123456789abcdef0123"), null);
  assert.equal(normalizeCliToken("vercel", "Bearer AbCdEfGhIjKlMnOpQrStUvWx"), null);
  assert.equal(normalizeCliToken("vercel", "AbCdEfGhIjKlMnOpQrStUvWx"), "AbCdEfGhIjKlMnOpQrStUvWx");
});

test("only the token lanes are token lanes", () => {
  assert.ok(isCliTokenLane("supabase"));
  assert.ok(isCliTokenLane("vercel"));
  assert.ok(!isCliTokenLane("aws"));
  assert.ok(!isCliTokenLane("toString"));
});
