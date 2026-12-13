/**
 * Probe the actual content of a visible image and PDF over the subscription.
 * Run with the tenant env and CODEX_VISION_PROBE_MODEL set. Always stream.
 *
 * The old transparent-pixel / NO_FILE probe did not measure content reading.
 * Its responses cannot establish that attachments were dropped. Content-based
 * probes passed on both lanes on 2026-10-27; use these fixtures for regressions.
 */
import { streamText, type ModelMessage } from "ai";

import { buildCodexModel } from "../src/codex-model.js";
import { loadEnv } from "../src/config.js";
import { VISION_RED_PNG, buildVisionPdf } from "../src/test-fixtures/vision.js";

const MODEL = process.env.CODEX_VISION_PROBE_MODEL ?? "gpt-5.6-terra";

type ProbeResult = {
  name: string;
  ok: boolean;
  ms: number;
  detail: string;
};

async function main(): Promise<void> {
  const env = loadEnv();
  const model = buildCodexModel(env, `codex/${MODEL}`);
  const results: ProbeResult[] = [];

  results.push(await probe("codex_text", "CODEX_TEXT_OK", () =>
    collect({
      model,
      messages: [
        { role: "user", content: "Reply with exactly: CODEX_TEXT_OK" },
      ],
    }),
  ));

  const imageMessages: ModelMessage[] = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "What is the dominant colour in this picture? Reply with one colour word.",
        },
        { type: "image", image: VISION_RED_PNG, mediaType: "image/png" },
      ],
    },
  ];
  results.push(await probe("codex_image", "red", () =>
    collect({ model, messages: imageMessages }),
  ));

  const pdfMessages: ModelMessage[] = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "Transcribe the code printed on this page. Reply with the code only.",
        },
        {
          type: "file",
          data: buildVisionPdf("PDF_PROBE_OK"),
          mediaType: "application/pdf",
          filename: "probe.pdf",
        },
      ],
    },
  ];
  results.push(await probe("codex_pdf", "PDF_PROBE_OK", () =>
    collect({ model, messages: pdfMessages }),
  ));

  console.log(`\n# Codex vision probe summary (model: ${MODEL})`);
  for (const row of results) {
    const mark = row.ok ? "OK" : "FAIL";
    console.log(`  [${mark}] ${row.name} (${row.ms}ms) — ${row.detail}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    process.exitCode = 1;
    console.log(`\n${failed.length} probe(s) failed.`);
  } else {
    console.log("\nAll probes passed — the Codex lane accepts vision input.");
  }
}

/**
 * Run one call and drain the stream into a single string.
 *
 * MUST stream: the Codex subscription backend rejects non-streaming Responses
 * calls outright with 400 `{"detail":"Stream must be set to true"}`, so a
 * `generateText` probe fails identically for text, image and PDF and looks
 * exactly like "vision unsupported". Agents hit this lane through
 * `streamText`, so streaming is also the faithful client.
 */
async function collect(
  options: Parameters<typeof streamText>[0],
): Promise<{ text: string }> {
  const result = streamText(options);
  let text = "";
  for await (const delta of result.textStream) text += delta;
  return { text };
}

async function probe(
  name: string,
  expected: string,
  fn: () => Promise<{ text: string }>,
): Promise<ProbeResult> {
  const started = Date.now();
  try {
    const { text } = await fn();
    const ms = Date.now() - started;
    const trimmed = text.trim();
    if (!trimmed) {
      return { name, ok: false, ms, detail: "empty response text" };
    }
    const ok = trimmed.toLowerCase() === expected.toLowerCase();
    const preview = trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed;
    return { name, ok, ms, detail: ok ? preview : `expected ${expected}; received ${preview}` };
  } catch (error) {
    return {
      name,
      ok: false,
      ms: Date.now() - started,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
