import { GoogleGenAI } from "@google/genai";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";

// Gemini URL context — the reading-public-web-pages tool. This module used
// to also carry `gemini_ocr`; that tool was retired in favour of `gpt_ocr`,
// whose faithful-transcription contract (character-for-character, mark
// [illegible], never guess) is what document work actually needs, and which
// reads workspace files as well as chat attachments.

export const GEMINI_URL_CONTEXT_TOOL_ID = "gemini_url_context";
const GEMINI_URL_CONTEXT_MODEL = "gemini-3.1-flash-lite" as const;
const MAX_URL_CONTEXT_URLS = 10;

export const GEMINI_URL_CONTEXT_SYSTEM_PROMPT = [
  "Web page fetch (Gemini URL context):",
  "1. Use `brave_web_search` first to discover titles, URLs, and snippets.",
  "2. Call `gemini_url_context` with official result URLs and a focused prompt (pricing tables, policy text, etc.).",
  "3. Fetch runs on Google's side — only `generativelanguage.googleapis.com` egress is required; do not curl/wget arbitrary hosts from the sandbox unless you need raw HTML bytes.",
  "4. Pass at most 10 URLs per call. Never pass Agent OS Drive attachment download URLs.",
].join("\n");

export const geminiUrlContextTool = createTool({
  id: GEMINI_URL_CONTEXT_TOOL_ID,
  description:
    "Read and extract information from public HTTP(S) URLs using Gemini URL context. Use after brave_web_search to inspect official docs or pricing pages without sandbox curl. Returns model-extracted text, not raw HTML.",
  inputSchema: z.object({
    prompt: z
      .string()
      .min(1)
      .describe(
        "What to extract or compare from the URLs (e.g. input/output token prices, caveats).",
      ),
    urls: z
      .array(z.string().url())
      .min(1)
      .max(MAX_URL_CONTEXT_URLS)
      .describe("HTTP(S) URLs to fetch (max 10). Prefer URLs from brave_web_search results."),
  }),
  outputSchema: z.object({
    text: z.string(),
    urls: z.array(z.string().url()),
    model: z.literal(GEMINI_URL_CONTEXT_MODEL),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) {
      throw new Error("Set GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY in runtime secrets.");
    }
    assertSharedKeyUsable("gemini", callingAgentSlug(context));

    const urls = normalizeUrlList(input.urls);
    if (urls.length === 0) {
      throw new Error("Provide at least one valid http(s) URL.");
    }

    const prompt = [
      input.prompt.trim(),
      "",
      "Use URL context for these URLs:",
      ...urls.map((url) => `- ${url}`),
    ].join("\n");

    const ai = new GoogleGenAI({ apiKey });
    const chunks: string[] = [];
    try {
      const response = await ai.models.generateContentStream({
        model: GEMINI_URL_CONTEXT_MODEL,
        config: {
          temperature: 0,
          tools: [{ urlContext: {} }],
        },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
      });
      for await (const chunk of response) {
        if (chunk.text) chunks.push(chunk.text);
      }
    } catch (error) {
      throw new Error(
        describeGeminiSdkError(error, "Gemini URL context request failed.", "Gemini URL context"),
      );
    }

    const text = chunks.join("").trim();
    if (!text) {
      throw new Error("Gemini URL context returned no text.");
    }
    return { text, urls, model: GEMINI_URL_CONTEXT_MODEL };
  },
});

function normalizeUrlList(urls: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      const href = parsed.href;
      if (seen.has(href)) continue;
      seen.add(href);
      out.push(href);
    } catch {
      continue;
    }
    if (out.length >= MAX_URL_CONTEXT_URLS) break;
  }
  return out;
}

function describeGeminiSdkError(error: unknown, fallback: string, label: string): string {
  if (!(error instanceof Error)) return fallback;
  const sdkError = error as Error & { status?: unknown; code?: unknown };
  const status = typeof sdkError.status === "number"
    ? sdkError.status
    : undefined;
  const code = typeof sdkError.code === "number"
    ? sdkError.code
    : undefined;
  if (status === 429 || code === 429) {
    return `${label} quota exhausted — ${error.message}`;
  }
  return error.message || fallback;
}
