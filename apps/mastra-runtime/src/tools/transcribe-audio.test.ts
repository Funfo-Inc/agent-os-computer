import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { transcribeAudioTool } from "./transcribe-audio";

// Exercises the tool the way the agentic loop calls it. The only case that
// reaches the network mocks fetch (the same seam voice-transcribe.test.ts
// uses), so the suite stays offline while covering the parts that matter:
// path containment, the cache round-trip, and every rejection reading as an
// instruction the agent can act on.

const AGENT_SLUG = "reception-agent";
const REL_DIR = "line-inbound/m1";
const REL_AUDIO = `${REL_DIR}/audio.m4a`;
const REL_TRANSCRIPT = `${REL_DIR}/transcript-audio.md`;

let root: string;
let agentRoot: string;
const savedEnv: Record<string, string | undefined> = {};

function contextFor(slug: string | null) {
  return {
    agent: slug ? { agentId: slug } : undefined,
    requestContext: { get: () => undefined },
  } as never;
}

type TranscribeToolResult = {
  text: string;
  char_count: number;
  transcript_path: string | null;
  cached: boolean;
  workspace_path: string;
};

async function run(
  input: unknown,
  slug: string | null = AGENT_SLUG,
): Promise<TranscribeToolResult> {
  const execute = transcribeAudioTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<TranscribeToolResult>;
  return execute(input, contextFor(slug));
}

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "OPENAI_API_KEY"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "transcribe-audio-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(join(agentRoot, REL_DIR), { recursive: true });
  await writeFile(join(agentRoot, REL_AUDIO), "not-really-m4a-bytes");
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "t_test";
  process.env.FUNFO_GATEWAY_SECRET = "secret";
  process.env.OPENAI_API_KEY = "sk-test";
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("a cached transcript is served from disk without any credential", async () => {
  // No key at all: proving the cache path never constructs a model call.
  delete process.env.OPENAI_API_KEY;
  await writeFile(join(agentRoot, REL_TRANSCRIPT), "already heard this one");
  const result = await run({ workspacePath: REL_AUDIO });
  assert.equal(result.cached, true);
  assert.equal(result.text, "already heard this one");
  assert.equal(result.transcript_path, REL_TRANSCRIPT);
  assert.equal(result.workspace_path, REL_AUDIO);
});

test("transcribe, persist next to the recording, then reuse on the second call", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ text: "three coffees please" }), {
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  try {
    const first = await run({ workspacePath: REL_AUDIO });
    assert.equal(first.cached, false);
    assert.equal(first.text, "three coffees please");
    assert.equal(first.transcript_path, REL_TRANSCRIPT);
    assert.equal(
      await readFile(join(agentRoot, REL_TRANSCRIPT), "utf8"),
      "three coffees please",
    );

    const second = await run({ workspacePath: REL_AUDIO });
    assert.equal(second.cached, true);
    assert.equal(second.text, "three coffees please");
    assert.equal(calls, 1, "the second call must not re-transcribe");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a missing key throws the ask-the-owner instruction, not a stack trace", async () => {
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(
    run({ workspacePath: REL_AUDIO }),
    (error: Error) => {
      assert.match(error.message, /OPENAI_API_KEY/);
      // The fix lives on the Keychain page; the agent should relay that.
      assert.match(error.message, /Keychain/);
      // And stay honest with the user meanwhile.
      assert.match(error.message, /could not listen/);
      return true;
    },
  );
});

test("paths outside the workspace are rejected before any disk read", async () => {
  await assert.rejects(run({ workspacePath: "/etc/passwd" }), /workspace-relative/);
  await assert.rejects(run({ workspacePath: "../../other-agent/secret.m4a" }), /escapes/);
});

test("a missing file names the path convention, not just ENOENT", async () => {
  await assert.rejects(
    run({ workspacePath: "line-inbound/nope/audio.m4a" }),
    /relative to the agent's workspace root/,
  );
});

test("an unknown extension asks for mimeType; a non-audio mimeType redirects", async () => {
  await writeFile(join(agentRoot, REL_DIR, "clip.bin"), "bytes");
  await assert.rejects(
    run({ workspacePath: `${REL_DIR}/clip.bin` }),
    /Supported extensions/,
  );
  await assert.rejects(
    run({ workspacePath: `${REL_DIR}/clip.bin`, mimeType: "application/pdf" }),
    /gpt_ocr/,
  );
});

test("the agent-root failure is the runtime's fault and says so", async () => {
  await assert.rejects(run({ workspacePath: REL_AUDIO }, null), /agent id/);
});
