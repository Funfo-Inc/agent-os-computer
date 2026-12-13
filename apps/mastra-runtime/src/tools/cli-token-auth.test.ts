import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import {
  SUPABASE_TOKEN_CLI,
  VERCEL_TOKEN_CLI,
  clearStagedCliToken,
  pickCliToken,
} from "./cli-token-auth.js";

// The per-agent token is a two-package contract: the control plane WRITES
// `SUPABASE_ACCESS_TOKEN__<SLUG>` / `VERCEL_TOKEN__<SLUG>` into the runtime
// secret store (`agentScopedRuntimeSecretKey`, src/lib/api/runtime-secret-keys.ts,
// via src/lib/connections/cli-token-auth.ts) and this tool READS them. The
// literal names below are the contract.
const SLUG = "deploy-bot";

describe("pickCliToken", () => {
  it("prefers the token connected to this agent over the agent computer's", () => {
    assert.equal(
      agentScopedSecretKey("SUPABASE_ACCESS_TOKEN", SLUG),
      "SUPABASE_ACCESS_TOKEN__DEPLOY_BOT",
    );
    assert.equal(agentScopedSecretKey("VERCEL_TOKEN", SLUG), "VERCEL_TOKEN__DEPLOY_BOT");
    const env = {
      SUPABASE_ACCESS_TOKEN__DEPLOY_BOT: "sbp_agentagentagentagentagent",
      SUPABASE_ACCESS_TOKEN: "sbp_sharedsharedsharedshared",
    };
    assert.deepEqual(pickCliToken(SUPABASE_TOKEN_CLI, env, SLUG), {
      token: "sbp_agentagentagentagentagent",
      source: "agent",
    });
  });

  it("falls back to the agent computer token, and to nothing", () => {
    assert.deepEqual(
      pickCliToken(VERCEL_TOKEN_CLI, { VERCEL_TOKEN: " sharedsharedshared1234 " }, SLUG),
      { token: "sharedsharedshared1234", source: "workspace" },
    );
    assert.equal(pickCliToken(VERCEL_TOKEN_CLI, { VERCEL_TOKEN: "  " }, SLUG), null);
    assert.equal(pickCliToken(VERCEL_TOKEN_CLI, {}, SLUG), null);
  });

  it("never reads another agent's token", () => {
    assert.equal(
      pickCliToken(VERCEL_TOKEN_CLI, { VERCEL_TOKEN__OTHER_AGENT: "otherotherotherother" }, SLUG),
      null,
    );
  });
});

describe("token shapes", () => {
  it("accepts real-looking tokens and rejects pasted junk", () => {
    assert.ok(SUPABASE_TOKEN_CLI.pattern.test(`sbp_${"a1".repeat(20)}`));
    assert.ok(!SUPABASE_TOKEN_CLI.pattern.test("a1b2c3d4e5f6a1b2c3d4e5f6"));
    assert.ok(!SUPABASE_TOKEN_CLI.pattern.test("sbp_ab cd"));
    assert.ok(VERCEL_TOKEN_CLI.pattern.test("AbCdEfGhIjKlMnOpQrStUvWx"));
    assert.ok(!VERCEL_TOKEN_CLI.pattern.test("Bearer AbCdEfGhIjKlMnOpQrStUvWx"));
    assert.ok(!VERCEL_TOKEN_CLI.pattern.test("short"));
  });
});

describe("clearStagedCliToken", () => {
  it("removes the staged token and everything the CLI cached beside it", async () => {
    const home = join(mkdtempSync(join(tmpdir(), "cli-token-")), "vercel");
    mkdirSync(join(home, ".local", "share", "com.vercel.cli"), { recursive: true });
    writeFileSync(join(home, "token"), "AbCdEfGhIjKlMnOpQrStUvWx\n");
    writeFileSync(join(home, ".local", "share", "com.vercel.cli", "auth.json"), "{}");
    await clearStagedCliToken(home);
    assert.equal(existsSync(home), false);
    // Idempotent: a second sweep of a missing dir is fine.
    await clearStagedCliToken(home);
  });
});
