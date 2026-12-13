import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";

import { RequestContext } from "@mastra/core/request-context";

import { agentAwsHome, agentSfHome, agentVercelHome } from "./config.js";
import { setActiveSharedKeyPolicy } from "./shared-key-policy.js";
import { awsPullAuthTool } from "./tools/aws-cli.js";
import { braveWebSearchTool } from "./tools/brave-search.js";
import { vercelPullAuthTool } from "./tools/cli-token-auth.js";
import { exaWebSearchTool } from "./tools/exa-search.js";
import { geminiUrlContextTool } from "./tools/gemini.js";
import { gptImageGenerateTool } from "./tools/gpt-image.js";
import { resolveOcrLanes } from "./tools/ocr-lane.js";
import { sfPullAuthTool } from "./tools/sf-cli.js";
import { textToSpeechTool } from "./tools/text-to-speech.js";
import { videoGenerateTool } from "./tools/video-generate.js";

// Every place a shared key leaves the store for an agent. The other half, that
// an open key still works, is covered by each tool's own tests.

const SLUG = "cody";
const ENV_KEYS = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_ACCESS_KEY_ID__CODY",
  "AWS_SECRET_ACCESS_KEY__CODY",
  "VERCEL_TOKEN",
  "VERCEL_TOKEN__CODY",
  "SFDX_AUTH_URL",
  "OPENAI_API_KEY",
  "BRAVE_SEARCH_API_KEY",
  "GEMINI_API_KEY",
  "EXA_API_KEY",
  "OPENROUTER_API_KEY",
  "BYTEPLUS_API_KEY",
];
const AWS_ID = "AKIAIOSFODNN7EXAMPLE";
const AWS_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const VERCEL = "vercel-token-abcdefghijkl";

function runContext(slug: string = SLUG) {
  const requestContext = new RequestContext();
  requestContext.set("agent_slug", slug);
  return { requestContext } as never;
}

function exec<R>(tool: unknown, input: unknown, context: unknown): Promise<R> {
  return (tool as { execute: (i: unknown, c: unknown) => Promise<R> }).execute(input, context);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

describe("shared keys at the point of use", () => {
  let root = "";
  const previous: Record<string, string | undefined> = {};

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "shared-key-tools-"));
    for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET"]) previous[key] = process.env[key];
    process.env.MASTRA_ROOT = root;
    process.env.TENANT_ID = "tenant";
    process.env.FUNFO_GATEWAY_SECRET = "gateway-secret";
  });
  after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  afterEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
    setActiveSharedKeyPolicy({ keys: {} });
  });

  describe("a staged key", () => {
    it("refuses an agent that isn't approved, and deletes a copy it still holds", async () => {
      process.env.AWS_ACCESS_KEY_ID = AWS_ID;
      process.env.AWS_SECRET_ACCESS_KEY = AWS_SECRET;
      const home = agentAwsHome(root, SLUG);
      await mkdir(home, { recursive: true });
      await writeFile(join(home, "credentials"), "old copy");

      const result = await exec<{ status: string; message: string }>(awsPullAuthTool, {}, runContext());
      assert.equal(result.status, "not_approved");
      assert.match(result.message, /isn't approved to use this agent computer's shared AWS key/);
      assert.equal(await exists(join(home, "credentials")), false);
    });

    it("hands it over once approved", async () => {
      process.env.AWS_ACCESS_KEY_ID = AWS_ID;
      process.env.AWS_SECRET_ACCESS_KEY = AWS_SECRET;
      setActiveSharedKeyPolicy({ keys: { aws: { who: "approval", access: { [SLUG]: "approved" } } } });
      const result = await exec<{ status: string }>(awsPullAuthTool, {}, runContext());
      assert.equal(result.status, "ok");
      assert.equal(await exists(join(agentAwsHome(root, SLUG), "credentials")), true);
    });

    it("hands it over to every agent on All agents", async () => {
      process.env.VERCEL_TOKEN = VERCEL;
      setActiveSharedKeyPolicy({ keys: { vercel: { who: "all", access: {} } } });
      const result = await exec<{ status: string }>(vercelPullAuthTool, {}, runContext());
      assert.equal(result.status, "ok");
      assert.equal(await exists(join(agentVercelHome(root, SLUG), "token")), true);
    });

    it("never gets in the way of an agent's own key", async () => {
      process.env.AWS_ACCESS_KEY_ID__CODY = AWS_ID;
      process.env.AWS_SECRET_ACCESS_KEY__CODY = AWS_SECRET;
      process.env.VERCEL_TOKEN__CODY = VERCEL;
      const aws = await exec<{ status: string }>(awsPullAuthTool, {}, runContext());
      const vercel = await exec<{ status: string }>(vercelPullAuthTool, {}, runContext());
      assert.equal(aws.status, "ok");
      assert.equal(vercel.status, "ok");
    });

    it("covers Salesforce and Vercel too", async () => {
      process.env.SFDX_AUTH_URL = "force://client:secret:token@example.my.salesforce.com";
      process.env.VERCEL_TOKEN = VERCEL;
      const sfHome = agentSfHome(root, SLUG);
      await mkdir(sfHome, { recursive: true });
      await writeFile(join(sfHome, "authurl"), "old copy");
      const sf = await exec<{ status: string }>(sfPullAuthTool, {}, runContext());
      const vercel = await exec<{ status: string }>(vercelPullAuthTool, {}, runContext());
      assert.equal(sf.status, "not_approved");
      assert.equal(vercel.status, "not_approved");
      assert.equal(await exists(join(sfHome, "authurl")), false);
    });

    it("says nothing about approval when no shared key is set", async () => {
      const result = await exec<{ status: string }>(awsPullAuthTool, {}, runContext());
      assert.equal(result.status, "no_secret");
    });
  });

  describe("a server-side key limited to approved agents", () => {
    const limited = {
      keys: {
        openai: { who: "approval" as const, access: {} },
        brave: { who: "approval" as const, access: {} },
        gemini: { who: "approval" as const, access: {} },
        exa: { who: "approval" as const, access: {} },
        openrouter: { who: "approval" as const, access: {} },
        byteplus: { who: "approval" as const, access: {} },
      },
    };

    const cases: Array<[string, string, unknown, unknown]> = [
      ["image generation", "OPENAI_API_KEY", gptImageGenerateTool, { prompt: "a cat" }],
      ["speech", "OPENAI_API_KEY", textToSpeechTool, { text: "hello" }],
      ["video", "BYTEPLUS_API_KEY", videoGenerateTool, { prompt: "a cat" }],
      ["Brave Search", "BRAVE_SEARCH_API_KEY", braveWebSearchTool, { query: "cats" }],
      ["Gemini URL context", "GEMINI_API_KEY", geminiUrlContextTool, { prompt: "read", urls: ["https://example.com"] }],
      ["Exa", "EXA_API_KEY", exaWebSearchTool, { query: "cats", objective: "learn about cats" }],
    ];
    for (const [name, envKey, tool, input] of cases) {
      it(`stops ${name} before any request is made`, async () => {
        process.env[envKey] = "a-shared-key";
        setActiveSharedKeyPolicy(limited);
        const realFetch = globalThis.fetch;
        let fetched = false;
        globalThis.fetch = (async () => {
          fetched = true;
          throw new Error("no request should be made");
        }) as typeof fetch;
        try {
          const context = { ...(runContext() as object), agent: { agentId: SLUG } };
          await assert.rejects(exec(tool, input, context), /isn't approved to use this agent computer's shared/);
          assert.equal(fetched, false);
        } finally {
          globalThis.fetch = realFetch;
        }
      });
    }

    it("takes the OCR tools off the key, leaving the subscription lane alone", () => {
      process.env.OPENAI_API_KEY = "a-shared-key";
      setActiveSharedKeyPolicy(limited);
      const context = (model: string) => {
        const requestContext = new RequestContext();
        requestContext.set("agent_slug", SLUG);
        requestContext.set("agent_model", model);
        return { requestContext } as never;
      };
      assert.throws(() => resolveOcrLanes(context("anthropic/claude-opus-5-5"), "gpt_ocr"), /isn't approved/);
      const lanes = resolveOcrLanes(context("codex/gpt-5.6-sol"), "gpt_ocr");
      assert.deepEqual([...new Set(lanes.map((lane) => lane.id))], ["subscription"]);
      setActiveSharedKeyPolicy({ keys: { openai: { who: "approval", access: { [SLUG]: "approved" } } } });
      assert.ok(resolveOcrLanes(context("anthropic/claude-opus-5-5"), "gpt_ocr").length > 0);
    });
  });
});
