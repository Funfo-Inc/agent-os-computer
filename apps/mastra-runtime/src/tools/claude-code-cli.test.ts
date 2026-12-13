// `claude_code_pull_token` and the API key switch: off, a missing Claude plan
// is never made up for with the Keychain's Anthropic key; on, the tool says
// whether the key can be used and writes nothing (claude-api-turn.ts).
import assert from "node:assert/strict";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";

import { RequestContext } from "@mastra/core/request-context";

import { startClaudeApiRelay, type ClaudeApiRelay } from "../claude-api-relay.js";
import { claudeApiKeyTurnEnv, runWithTurnCommandEnv } from "../claude-api-turn.js";
import { agentClaudeHome } from "../config.js";
import { setActiveSharedKeyPolicy } from "../shared-key-policy.js";
import { claudeCodePullTokenTool } from "./claude-code-cli.js";

const SLUG = "cody";
const SECRET = "gateway-secret";
const SAVED_ENV = [
  "MASTRA_ROOT",
  "TENANT_ID",
  "FUNFO_GATEWAY_SECRET",
  "APP_URL",
  "FUNFO_AUDIT_INGEST_URL",
  "ANTHROPIC_API_KEY",
] as const;

type Output = { status: string; message: string; tokenHint: string | null };

function pull(apiKey = false): Promise<Output> {
  const requestContext = new RequestContext();
  requestContext.set("agent_slug", SLUG);
  if (apiKey) {
    requestContext.set("coding_cli", "claude-code");
    requestContext.set("coding_cli_auth", "api-key");
  }
  const turnEnv = claudeApiKeyTurnEnv({
    gatewaySecret: SECRET,
    agentSlug: SLUG,
    toolNames: ["claude_code_pull_token"],
    requestContext,
  });
  return runWithTurnCommandEnv(turnEnv, () =>
    (claudeCodePullTokenTool as unknown as { execute: (i: unknown, c: unknown) => Promise<Output> }).execute(
      {},
      { requestContext },
    ),
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe("claude_code_pull_token and the API key switch", () => {
  let root = "";
  let home = "";
  let fetched = 0;
  const previous: Record<string, string | undefined> = {};
  const realFetch = globalThis.fetch;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "claude-code-pull-"));
    home = agentClaudeHome(root, SLUG);
    for (const key of SAVED_ENV) previous[key] = process.env[key];
    process.env.MASTRA_ROOT = root;
    process.env.TENANT_ID = "tenant";
    process.env.FUNFO_GATEWAY_SECRET = SECRET;
    process.env.APP_URL = "https://control.example";
    delete process.env.FUNFO_AUDIT_INGEST_URL;
    // The control plane holds no Claude plan for this agent.
    globalThis.fetch = (async () => {
      fetched += 1;
      return new Response(JSON.stringify({ error: "not connected" }), { status: 404 });
    }) as typeof fetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });

  afterEach(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    setActiveSharedKeyPolicy({ keys: {} });
    fetched = 0;
    await rm(home, { recursive: true, force: true });
  });

  it("off: no plan means not connected, even with a key in the Keychain, and points at the switch", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-real";
    const result = await pull();
    assert.equal(result.status, "no_connection");
    assert.match(result.message, /API key turned on in the model picker/);
    assert.equal(fetched, 1);
    assert.equal(await exists(home), false);
  });

  it("on: says when the Keychain has no Anthropic key, without asking for the plan", async () => {
    const result = await pull(true);
    assert.equal(result.status, "no_connection");
    assert.match(result.message, /Settings → Keychain/);
    assert.equal(fetched, 0);
  });

  it("on: says when the Keychain holds the key back from this agent", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-real";
    setActiveSharedKeyPolicy({ keys: { anthropic: { who: "approval", access: {} } } });
    const result = await pull(true);
    assert.equal(result.status, "not_approved");
    assert.match(result.message, /isn't approved to use this agent computer's shared Anthropic key/);
  });

  it("on: says when what the Keychain holds is not an Anthropic API key", async () => {
    process.env.ANTHROPIC_API_KEY = "ファンフォ株式会社｜ab 天增转化方案";
    const result = await pull(true);
    assert.equal(result.status, "no_connection");
    assert.match(result.message, /is not an Anthropic API key \(those start with sk-ant-\)/);
    assert.equal(fetched, 0);
  });

  it("on: says so when the relay is not running", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-real";
    const result = await pull(true);
    assert.equal(result.status, "error");
    assert.match(result.message, /restart the agent computer/);
  });

  describe("with the relay running", () => {
    let relay: ClaudeApiRelay;
    before(async () => {
      relay = await startClaudeApiRelay({ secrets: () => [SECRET] });
    });
    after(async () => {
      await relay.close();
    });

    it("on: the message runs on the key, and nothing is written or fetched", async () => {
      process.env.ANTHROPIC_API_KEY = "sk-ant-real";
      const result = await pull(true);
      assert.equal(result.status, "ok");
      assert.match(result.message, /billed to that key/);
      assert.doesNotMatch(result.message, /sk-ant-real/);
      assert.equal(fetched, 0);
      assert.equal(await exists(home) ? (await readdir(home)).length : 0, 0);
    });
  });
});
