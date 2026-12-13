import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  describeApiFailure,
  gptImageGenerateTool,
  normalizeSize,
  outputPaths,
} from "./gpt-image";

// Exercises the tool the way the agentic loop calls it, with `fetch` mocked
// (the same seam the audio tools' tests use) so the suite stays offline while
// covering what matters: the key gate, which endpoint and model a call lands
// on, that the bytes reach the workspace, and that every rejection reads as
// an instruction the agent can act on.

const AGENT_SLUG = "image-agent";
const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

let root: string;
let agentRoot: string;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let calls: { url: string; init: RequestInit | undefined }[] = [];

type ToolResult = {
  images: { workspace_path: string; imagePath: string | null; bytes: number }[];
  imagePath: string | null;
  model: string;
  mode: string;
  size: string;
  quality: string;
  output_format: string;
};

function contextFor(slug: string | null, attachments: unknown = undefined) {
  return {
    agent: slug ? { agentId: slug } : undefined,
    requestContext: { get: (key: string) => (key === "attachments" ? attachments : undefined) },
  } as never;
}

async function run(input: unknown, slug: string | null = AGENT_SLUG, attachments?: unknown): Promise<ToolResult> {
  const execute = gptImageGenerateTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<ToolResult>;
  return execute(input, contextFor(slug, attachments));
}

/** A fetch that answers the Images API with one PNG and records the call. */
function mockImagesApi(images = 1) {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        data: Array.from({ length: images }, () => ({ b64_json: PNG_BYTES.toString("base64") })),
        usage: { input_tokens: 12, output_tokens: 1000, total_tokens: 1012 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
}

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "OPENAI_API_KEY", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "gpt-image-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(agentRoot, { recursive: true });
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "t_test";
  process.env.FUNFO_GATEWAY_SECRET = "secret";
  process.env.OPENAI_API_KEY = "sk-test";
  // No control plane: the chat upload is skipped and imagePath stays null.
  delete process.env.APP_URL;
  calls = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("a missing OPENAI_API_KEY is an instruction, not a provider 401", async () => {
  delete process.env.OPENAI_API_KEY;
  mockImagesApi();
  await assert.rejects(run({ prompt: "a red bicycle" }), /OPENAI_API_KEY.*Keychain/s);
  assert.equal(calls.length, 0, "no request should leave the box without a key");
});

test("a fresh generation goes to /images/generations on Flare and lands in the workspace", async () => {
  mockImagesApi();
  const result = await run({ prompt: "A red bicycle leaning on a white wall", workspacePath: "images/bike" });

  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/v1\/images\/generations$/);
  const body = JSON.parse(String(calls[0]!.init?.body)) as Record<string, unknown>;
  assert.equal(body.model, "gpt-image-2.6-flare");
  assert.equal(body.size, "1024x1024");
  assert.equal(body.quality, "high");
  assert.equal(body.output_format, "png");
  assert.equal(body.n, 1);
  assert.equal("background" in body, false, "auto background is the API default and is not sent");

  assert.equal(result.mode, "generate");
  assert.equal(result.model, "gpt-image-2.6-flare");
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0]!.workspace_path, "images/bike.png");
  assert.equal(result.images[0]!.imagePath, null);
  assert.equal(result.imagePath, null);
  const written = await readFile(join(agentRoot, "images/bike.png"));
  assert.deepEqual(written, PNG_BYTES);
});

test("reference images turn the call into a multipart edit on Sunburst", async () => {
  await mkdir(join(agentRoot, "refs"), { recursive: true });
  await writeFile(join(agentRoot, "refs/product.jpg"), Buffer.from("not-really-jpeg"));
  mockImagesApi();
  const result = await run({
    prompt: "Place the product on a marble table",
    referenceImages: ["refs/product.jpg"],
    quality: "xhigh",
    size: "1536x1024",
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/v1\/images\/edits$/);
  const form = calls[0]!.init?.body as FormData;
  assert.ok(form instanceof FormData, "an edit is a multipart request");
  assert.equal(form.get("model"), "gpt-image-2.6-sunburst");
  assert.equal(form.has("input_fidelity"), false, "the 2.5 and 2.6 models all reject input_fidelity with HTTP 400");
  assert.equal(form.get("quality"), "xhigh");
  assert.equal(form.get("size"), "1536x1024");
  const images = form.getAll("image[]");
  assert.equal(images.length, 1);
  assert.equal((images[0] as File).type, "image/jpeg");
  assert.equal(result.mode, "edit");
  assert.equal(result.model, "gpt-image-2.6-sunburst");
});

test("a chat attachment can be a reference image, fetched from its download URL", async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith("https://drive.test/")) {
      return new Response(new Uint8Array(PNG_BYTES), { status: 200, headers: { "Content-Type": "image/png" } });
    }
    return new Response(JSON.stringify({ data: [{ b64_json: PNG_BYTES.toString("base64") }] }), { status: 200 });
  }) as typeof fetch;
  const attachments = [
    {
      drive_object_id: "0b1c9d3e-1111-4222-8333-444455556666",
      filename: "logo.png",
      mime_type: "image/png",
      download_url: "https://drive.test/logo.png",
    },
  ];
  const result = await run(
    { prompt: "Make it a sticker", referenceImages: ["logo.png"], background: "transparent" },
    AGENT_SLUG,
    attachments,
  );
  assert.equal(calls[0]!.url, "https://drive.test/logo.png");
  assert.match(calls[1]!.url, /\/images\/edits$/);
  const form = calls[1]!.init?.body as FormData;
  assert.equal(form.get("background"), "transparent");
  assert.equal(result.mode, "edit");
});

test("a mask without a reference image, and transparency on JPEG, are refused up front", async () => {
  mockImagesApi();
  await assert.rejects(run({ prompt: "x", maskPath: "mask.png" }), /maskPath only applies to an edit/);
  await assert.rejects(
    run({ prompt: "x", background: "transparent", outputFormat: "jpeg" }),
    /transparent background needs outputFormat png, webp, gif or svg/,
  );
  assert.equal(calls.length, 0);
});

test("a reference image outside the workspace is rejected before any request", async () => {
  mockImagesApi();
  await assert.rejects(run({ prompt: "x", referenceImages: ["../elsewhere.png"] }), /escapes the workspace root/);
  await assert.rejects(run({ prompt: "x", referenceImages: ["refs/missing.png"] }), /No file at workspace path/);
  assert.equal(calls.length, 0);
});

test("several images are numbered and each is written", async () => {
  mockImagesApi(3);
  const result = await run({ prompt: "three colourways of a mug", n: 3, workspacePath: "mugs/colour.webp", outputFormat: "webp" });
  assert.deepEqual(
    result.images.map((i) => i.workspace_path),
    ["mugs/colour-1.webp", "mugs/colour-2.webp", "mugs/colour-3.webp"],
  );
  for (const image of result.images) {
    assert.deepEqual(await readFile(join(agentRoot, image.workspace_path)), PNG_BYTES);
  }
});

test("an API failure is reported with its message and the fix", async () => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ error: { message: "Incorrect API key provided" } }), { status: 401 });
  }) as typeof fetch;
  await assert.rejects(run({ prompt: "x" }), /rejected the OPENAI_API_KEY.*Incorrect API key provided/s);
});

test("no agent identity means no output location", async () => {
  mockImagesApi();
  await assert.rejects(run({ prompt: "x" }, null), /could not resolve the calling agent's workspace/);
});

test("normalizeSize enforces the 2.6 models' size rules", () => {
  assert.equal(normalizeSize(undefined), "1024x1024");
  assert.equal(normalizeSize(undefined, "512x512"), "512x512", "a GIF's default frame size");
  assert.equal(normalizeSize("768x768", "512x512"), "768x768", "an asked-for size wins over the fallback");
  assert.equal(normalizeSize(" AUTO "), "auto");
  assert.equal(normalizeSize("1536x864"), "1536x864");
  assert.throws(() => normalizeSize("1000x1000"), /divisible by 16/);
  assert.throws(() => normalizeSize("3200x800"), /1:3 to 3:1/);
  assert.throws(() => normalizeSize("3840x2176"), /3840x2160 maximum/);
  assert.throws(() => normalizeSize("large"), /Unsupported size/);
});

test("outputPaths keeps a requested stem, swaps the extension, and slugs the prompt by default", () => {
  assert.deepEqual(outputPaths("banners/hero.jpg", "x", "png", 1), ["banners/hero.png"]);
  assert.deepEqual(outputPaths("banners/hero", "x", "jpeg", 2), ["banners/hero-1.jpg", "banners/hero-2.jpg"]);
  const [auto] = outputPaths(undefined, "A red bicycle, leaning on a white wall!", "webp", 1);
  assert.match(auto!, /^images\/\d{8}-\d{6}-a-red-bicycle-leaning-on\.webp$/);
  assert.deepEqual(outputPaths("logos/mark.svg", "x", "svg", 1), ["logos/mark.svg"]);
  assert.deepEqual(outputPaths("anim/loop.png", "x", "gif", 1), ["anim/loop.gif"]);
  assert.deepEqual(outputPaths("anim/loop.gif", "x", "png", 1), ["anim/loop.png"]);
});

test("describeApiFailure names the fix for the failures an operator can act on", () => {
  assert.match(describeApiFailure(429, ""), /rate-limited or out of quota/);
  assert.match(describeApiFailure(400, JSON.stringify({ error: { message: "Your request was rejected by our safety system" } })), /content grounds/);
  // The API's own words when GIF frames are too big for one sheet (2026-11-09).
  assert.match(
    describeApiFailure(400, JSON.stringify({ error: { message: "No supported sheet fits 3 GIF frames at size '1024x1024'." } })),
    /512x512 fits 16 frames/,
  );
  assert.match(describeApiFailure(500, "boom"), /HTTP 500\): boom/);
});

test("a stale inputFidelity argument is ignored, never forwarded", async () => {
  await mkdir(join(agentRoot, "refs"), { recursive: true });
  await writeFile(join(agentRoot, "refs/logo.png"), PNG_BYTES);
  mockImagesApi();
  // The model emits every optional key it has ever seen; a transcript or a
  // cached schema from image 0.89.0 can still carry this one. The 2.5 and 2.6
  // models all answer it with HTTP 400, so it must never reach the wire (thread
  // 17000dea, 2026-09-09: four edits in a row died on it).
  await run({ prompt: "Same logo, on a marble table", referenceImages: ["refs/logo.png"], inputFidelity: "high" });

  assert.equal(calls.length, 1);
  const form = calls[0]!.init?.body as FormData;
  assert.equal(form.has("input_fidelity"), false);
  assert.equal(form.get("model"), "gpt-image-2.6-sunburst");
});

// --- Images 2.6 features --------------------------------------------------------

async function writeRef(name = "refs/teapot.png") {
  await mkdir(join(agentRoot, "refs"), { recursive: true });
  await writeFile(join(agentRoot, name), PNG_BYTES);
  return name;
}

function jsonBody(i = 0): Record<string, unknown> {
  return JSON.parse(String(calls[i]!.init?.body)) as Record<string, unknown>;
}

test("complexity is sent when asked for, on generations and edits, and left to the API otherwise", async () => {
  mockImagesApi();
  await run({ prompt: "a market poster", complexity: "low" });
  assert.equal(jsonBody(0).complexity, "low");

  await run({ prompt: "a plain red circle" });
  assert.equal("complexity" in jsonBody(1), false, "omitted → the API's default (high)");

  const ref = await writeRef();
  await run({ prompt: "add steam", referenceImages: [ref], complexity: "medium" });
  assert.equal((calls[2]!.init?.body as FormData).get("complexity"), "medium");
});

test("SVG output names the writer model, makes one file, and reports the writer's usage", async () => {
  const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        data: [{ b64_json: SVG.toString("base64") }],
        usage: { input_tokens: 20, output_tokens: 824, total_tokens: 844 },
        svg_usage: { model: "gpt-5.6-terra", input_tokens: 1602, output_tokens: 2127, reasoning_tokens: 75, total_tokens: 3729 },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const result = await run({ prompt: "a teapot icon", outputFormat: "svg", workspacePath: "icons/teapot.png" }) as ToolResult & {
    svg_usage: Record<string, unknown> | null;
  };
  const body = jsonBody(0);
  assert.equal(body.output_format, "svg");
  assert.deepEqual(body.svg, { model: "gpt-5.6-terra" }, "the API refuses SVG without svg.model");
  assert.equal(result.images[0]!.workspace_path, "icons/teapot.svg");
  assert.deepEqual(await readFile(join(agentRoot, "icons/teapot.svg")), SVG);
  assert.equal(result.svg_usage?.model, "gpt-5.6-terra");
  assert.equal(result.svg_usage?.output_tokens, 2127);

  await run({ prompt: "an intricate crest", outputFormat: "svg", svgModel: "gpt-6-astra" });
  assert.deepEqual(jsonBody(1).svg, { model: "gpt-6-astra" });

  const ref = await writeRef();
  await run({ prompt: "make it a flat vector", referenceImages: [ref], outputFormat: "svg" });
  assert.equal((calls[2]!.init?.body as FormData).get("svg[model]"), "gpt-5.6-terra", "the multipart spelling on edits");
});

test("SVG makes one image per call", async () => {
  mockImagesApi();
  await assert.rejects(run({ prompt: "icons", outputFormat: "svg", n: 2 }), /one image per call/);
  assert.equal(calls.length, 0);
});

test("a GIF defaults to 512x512 frames and carries its frame settings", async () => {
  mockImagesApi();
  const result = await run({ prompt: "a blinking star, looping", outputFormat: "gif", frameCount: 6, frameDurationMs: 120 });
  const body = jsonBody(0);
  assert.equal(body.output_format, "gif");
  assert.equal(body.size, "512x512", "1024x1024 fits no GIF sheet");
  assert.equal(body.frame_count, 6);
  assert.equal(body.frame_duration_ms, 120);
  assert.equal("svg" in body, false);
  assert.match(result.images[0]!.workspace_path, /\.gif$/);

  const ref = await writeRef();
  await run({ prompt: "animate steam", referenceImages: [ref], outputFormat: "gif", size: "768x768", frameCount: 9 });
  const form = calls[1]!.init?.body as FormData;
  assert.equal(form.get("size"), "768x768");
  assert.equal(form.get("frame_count"), "9");
  assert.equal(form.has("frame_duration_ms"), false, "unset → the API's 200 ms");
});

test("format-only settings stay home when the format doesn't match", async () => {
  mockImagesApi();
  // The model emits every optional key it knows about; the API rejects
  // frame_count on anything but a GIF.
  await run({ prompt: "a star", outputFormat: "png", frameCount: 4, frameDurationMs: 100, svgModel: "gpt-6-astra" });
  const body = jsonBody(0);
  assert.equal("frame_count" in body, false);
  assert.equal("frame_duration_ms" in body, false);
  assert.equal("svg" in body, false);
  assert.equal(body.size, "1024x1024");
});

test("a GIF can't take a mask", async () => {
  const ref = await writeRef();
  await writeFile(join(agentRoot, "refs/mask.png"), PNG_BYTES);
  mockImagesApi();
  await assert.rejects(
    run({ prompt: "animate", referenceImages: [ref], maskPath: "refs/mask.png", outputFormat: "gif" }),
    /GIF can't use maskPath/,
  );
  assert.equal(calls.length, 0);
});

test("markup rides along with the first reference image as its own field", async () => {
  const ref = await writeRef();
  const second = await writeRef("refs/lid-shape.png");
  await writeFile(join(agentRoot, "refs/marks.png"), PNG_BYTES);
  mockImagesApi();
  await run({ prompt: "Replace the circled lid with the second image's shape", referenceImages: [ref, second], markupPath: "refs/marks.png" });

  const form = calls[0]!.init?.body as FormData;
  assert.equal(form.getAll("image[]").length, 2);
  const markup = form.get("markup") as File;
  assert.ok(markup, "markup is sent");
  assert.equal(markup.type, "image/png");
  assert.equal(markup.name, "marks.png");
  assert.equal(form.has("mask"), false);
});

test("markup can come from a chat attachment a person drew", async () => {
  const ref = await writeRef();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith("https://drive.test/")) {
      return new Response(new Uint8Array(PNG_BYTES), { status: 200 });
    }
    return new Response(JSON.stringify({ data: [{ b64_json: PNG_BYTES.toString("base64") }] }), { status: 200 });
  }) as typeof fetch;
  const attachments = [
    { drive_object_id: "1b1c9d3e-1111-4222-8333-444455556666", filename: "circled.png", mime_type: "image/png", download_url: "https://drive.test/circled.png" },
  ];
  await run({ prompt: "Make the circled lid gold", referenceImages: [ref], markupPath: "circled.png" }, AGENT_SLUG, attachments);
  assert.equal(calls[0]!.url, "https://drive.test/circled.png");
  assert.ok((calls[1]!.init?.body as FormData).get("markup"));
});

test("markup is refused without a reference image, with a mask, or as anything but PNG", async () => {
  const ref = await writeRef();
  await writeFile(join(agentRoot, "refs/marks.png"), PNG_BYTES);
  await writeFile(join(agentRoot, "refs/marks.jpg"), Buffer.from("jpeg"));
  mockImagesApi();
  await assert.rejects(run({ prompt: "x", markupPath: "refs/marks.png" }), /markupPath only applies to an edit/);
  await assert.rejects(
    run({ prompt: "x", referenceImages: [ref], markupPath: "refs/marks.png", maskPath: "refs/marks.png" }),
    /maskPath or markupPath, not both/,
  );
  await assert.rejects(
    run({ prompt: "x", referenceImages: [ref], markupPath: "refs/marks.jpg" }),
    /markup must be a transparent PNG/,
  );
  assert.equal(calls.length, 0);
});
