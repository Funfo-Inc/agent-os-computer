/**
 * Probe the Gemini API lane (plain generate + URL context) against the live
 * API. The OCR half of this probe went away with `gemini_ocr`; URL context is
 * the remaining Gemini-keyed tool.
 *
 *   cd apps/mastra-runtime
 *   npm run test:gemini
 */
import { GoogleGenAI } from "@google/genai";

const MODEL = "gemini-3.1-flash-lite";

type ProbeResult = {
  name: string;
  ok: boolean;
  ms: number;
  detail: string;
};

async function main(): Promise<void> {
  const apiKey =
    process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error("Set GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY");
  }

  const ai = new GoogleGenAI({ apiKey });
  const results: ProbeResult[] = [];

  results.push(await probe("generate_plain", () =>
    ai.models.generateContent({
      model: MODEL,
      config: { temperature: 0, responseMimeType: "text/plain" },
      contents: [{
        role: "user",
        parts: [{ text: "Reply with exactly: GEMINI_PROBE_OK" }],
      }],
    }),
  ));

  const urlContextUrl =
    process.env.GEMINI_URL_CONTEXT_PROBE_URL ?? "https://ai.google.dev/";
  results.push(await probe("url_context", () =>
    ai.models.generateContent({
      model: MODEL,
      config: { temperature: 0, tools: [{ urlContext: {} }] },
      contents: [{
        role: "user",
        parts: [{
          text: `Summarize the page title and one fact from this URL in one sentence:\n${urlContextUrl}`,
        }],
      }],
    }),
  ));

  console.log("\n# Gemini probe summary");
  for (const row of results) {
    const mark = row.ok ? "OK" : "FAIL";
    console.log(`  [${mark}] ${row.name} (${row.ms}ms) — ${row.detail}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    process.exitCode = 1;
    console.log(`\n${failed.length} probe(s) failed.`);
  } else {
    console.log("\nAll probes passed.");
  }
}

async function probe(
  name: string,
  fn: () => Promise<{ text?: string | null }>,
): Promise<ProbeResult> {
  const started = Date.now();
  try {
    const response = await fn();
    const text = (response.text ?? "").trim();
    const ms = Date.now() - started;
    if (!text) {
      return { name, ok: false, ms, detail: "empty response text" };
    }
    const preview = text.length > 120 ? `${text.slice(0, 120)}…` : text;
    return { name, ok: true, ms, detail: preview };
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
