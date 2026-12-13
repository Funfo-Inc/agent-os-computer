import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { gptOcrTool } from "./gpt-ocr";

// Exercises the `workspacePath` input the way the agentic loop calls the tool.
// Every case here resolves WITHOUT a model call: either the transcript is
// already cached on disk (the happy path — proving path derivation and cache
// reuse line up), or the input is rejected before any network call. That keeps
// the suite offline while still covering the code that decides which bytes get
// OCR'd, which is the part that must never read outside the workspace.

const AGENT_SLUG = "receipts-agent";
const REL_DIR = "users/alice@example.com/workspace/thread-1/証憑確認";
const REL_IMAGE = `${REL_DIR}/photo_1784883799864.JPEG`;

let root: string;
let agentRoot: string;
const savedEnv: Record<string, string | undefined> = {};

function contextFor(slug: string | null) {
  return {
    agent: slug ? { agentId: slug } : undefined,
    requestContext: { get: () => undefined },
  } as never;
}

type OcrResult = {
  text: string;
  char_count: number;
  ocr_path: string | null;
  transcript_path: string | null;
  cached: boolean;
  workspace_path: string | null;
  attachment: unknown;
};

async function run(input: unknown, slug: string | null = AGENT_SLUG): Promise<OcrResult> {
  const execute = gptOcrTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<OcrResult>;
  return execute(input, contextFor(slug));
}

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "OPENAI_API_KEY"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "gpt-ocr-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(join(agentRoot, REL_DIR), { recursive: true });
  await writeFile(join(agentRoot, REL_IMAGE), "not-really-a-jpeg");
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

test("workspacePath serves the cached transcript beside the file", async () => {
  const transcriptRel = `${REL_DIR}/ocr-gpt-photo_1784883799864.md`;
  await writeFile(join(agentRoot, transcriptRel), "入金 12,345 円", "utf8");

  const result = await run({ workspacePath: REL_IMAGE });

  assert.equal(result.text, "入金 12,345 円");
  assert.equal(result.cached, true);
  assert.equal(result.transcript_path, transcriptRel);
  assert.equal(result.ocr_path, transcriptRel);
  assert.equal(result.workspace_path, REL_IMAGE);
  assert.equal(result.attachment, null);
});

test("a custom prompt reads its own cached extraction, not the transcript", async () => {
  await writeFile(join(agentRoot, `${REL_DIR}/ocr-gpt-photo_1784883799864.md`), "full text", "utf8");
  // sha256("total only").slice(0, 16) — the extraction filename is derived
  // from the prompt so the same prompt is idempotent.
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update("total only").digest("hex").slice(0, 16);
  const extractionRel = `${REL_DIR}/extractions-gpt/photo_1784883799864-${hash}.md`;
  await mkdir(join(agentRoot, `${REL_DIR}/extractions-gpt`), { recursive: true });
  await writeFile(join(agentRoot, extractionRel), "12345", "utf8");

  const result = await run({ workspacePath: REL_IMAGE, prompt: "total only" });

  assert.equal(result.text, "12345");
  assert.equal(result.ocr_path, extractionRel);
  assert.equal(result.transcript_path, `${REL_DIR}/ocr-gpt-photo_1784883799864.md`);
});

test("paths escaping the workspace root are rejected", async () => {
  await assert.rejects(
    run({ workspacePath: "../../etc/passwd" }),
    /escapes the workspace root/,
  );
  await assert.rejects(
    run({ workspacePath: "/etc/passwd" }),
    /workspace-relative path/,
  );
});

test("a missing file names the path instead of failing opaquely", async () => {
  await assert.rejects(
    run({ workspacePath: `${REL_DIR}/nope.jpg` }),
    /No file at workspace path/,
  );
});

test("an unsupported extension is rejected before any model call", async () => {
  await writeFile(join(agentRoot, `${REL_DIR}/scan.heic`), "bytes");
  await assert.rejects(
    run({ workspacePath: `${REL_DIR}/scan.heic` }),
    /Cannot tell the file type/,
  );
  await assert.rejects(
    run({ workspacePath: `${REL_DIR}/scan.heic`, mimeType: "image/heic" }),
    /does not support image\/heic/,
  );
});

test("an empty attachment manifest points at workspacePath", async () => {
  await assert.rejects(
    run({ attachmentIndex: 0 }),
    /call gpt_ocr again with workspacePath/,
  );
});
