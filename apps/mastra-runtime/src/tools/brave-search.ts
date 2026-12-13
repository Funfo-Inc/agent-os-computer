import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { describeError, isRecord, readJson } from "./common.js";

export const BRAVE_WEB_SEARCH_TOOL_ID = "brave_web_search";
const BRAVE_WEB_SEARCH_API = "https://api.search.brave.com/res/v1/web/search";

export const BRAVE_WEB_SEARCH_SYSTEM_PROMPT = [
  "Web research workflow:",
  "1. Call `brave_web_search` with a focused query to get titles, URLs, and snippets.",
  "2. Call `gemini_url_context` with result URLs and a focused extraction prompt (official docs, pricing tables).",
  "3. Use sandbox curl/wget only when you need raw HTML bytes; it requires per-host egress allowlisting.",
  "4. Never curl Agent OS Drive attachment download URLs — read staged files via workspace paths from the attachment manifest.",
].join("\n");

export const braveWebSearchTool = createTool({
  id: BRAVE_WEB_SEARCH_TOOL_ID,
  description:
    "Search the web via the Brave Search API. Returns ranked titles, URLs, and snippets. To read page bodies, use gemini_url_context on result URLs (preferred) or sandbox curl/wget when raw HTML is required.",
  inputSchema: z.object({
    query: z.string().min(1).describe("Search query. Brave search operators (quotes, site:, filetype:) may be included in the query string."),
    count: z
      .number()
      .int()
      .min(1)
      .max(20)
      .optional()
      .describe("Maximum results to return (default 10, Brave max 20)."),
    country: z
      .string()
      .length(2)
      .optional()
      .describe("Two-letter country code for result targeting (e.g. US, JP)."),
    search_lang: z
      .string()
      .optional()
      .describe("Brave Search language code to filter results. Use jp for Japanese (not ja), en for English, etc."),
  }),
  outputSchema: z.object({
    query: z.string(),
    results: z.array(
      z.object({
        title: z.string(),
        url: z.string().url(),
        description: z.string(),
      }),
    ),
    more_results_available: z.boolean().optional(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.BRAVE_SEARCH_API_KEY;
    if (!apiKey) {
      throw new Error("Set BRAVE_SEARCH_API_KEY in runtime secrets (Settings → Runtime secrets).");
    }
    assertSharedKeyUsable("brave", callingAgentSlug(context));

    const params = new URLSearchParams({
      q: input.query.trim(),
      count: String(input.count ?? 10),
    });
    if (input.country) params.set("country", input.country.toUpperCase());
    const searchLang = normalizeBraveSearchLang(input.search_lang);
    if (searchLang) params.set("search_lang", searchLang);

    const response = await fetch(`${BRAVE_WEB_SEARCH_API}?${params.toString()}`, {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": apiKey,
      },
    });
    const body = await readJson(response);
    if (!response.ok) {
      throw new Error(
        describeBraveSearchError(response.status, body) ??
          `Brave web search failed (HTTP ${response.status}).`,
      );
    }

    const results = parseBraveWebResults(body);
    const moreAvailable = parseMoreResultsAvailable(body);
    return {
      query: input.query.trim(),
      results,
      ...(moreAvailable === undefined ? {} : { more_results_available: moreAvailable }),
    };
  },
});

function parseBraveWebResults(body: unknown): Array<{ title: string; url: string; description: string }> {
  if (!isRecord(body) || !isRecord(body.web) || !Array.isArray(body.web.results)) {
    return [];
  }
  return body.web.results.flatMap((item) => {
    if (!isRecord(item)) return [];
    const title = item.title;
    const url = item.url;
    const description = item.description;
    if (typeof title !== "string" || typeof url !== "string") return [];
    return [{
      title,
      url,
      description: typeof description === "string" ? description : "",
    }];
  });
}

function parseMoreResultsAvailable(body: unknown): boolean | undefined {
  if (!isRecord(body) || !isRecord(body.query)) return undefined;
  const value = body.query.more_results_available;
  return typeof value === "boolean" ? value : undefined;
}

function normalizeBraveSearchLang(value: string | undefined): string | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  // Brave's API uses `jp` for Japanese. Models naturally produce ISO `ja`,
  // so normalize the common alias before it becomes a hard-to-read 422.
  const aliases: Record<string, string> = {
    ja: "jp",
    "ja-jp": "jp",
    zh: "zh-hans",
    "zh-cn": "zh-hans",
    "zh-tw": "zh-hant",
    no: "nb",
  };
  return aliases[normalized] ?? normalized;
}

function describeBraveSearchError(status: number, body: unknown): string | null {
  if (isRecord(body)) {
    const message = extractBraveErrorMessage(body);
    if (message) {
      if (status === 401 || status === 403) {
        return `Brave web search authentication failed: ${message}. Check BRAVE_SEARCH_API_KEY in runtime secrets.`;
      }
      if (status === 429) {
        return `Brave web search rate limit exceeded: ${message}`;
      }
      return `Brave web search failed: ${message}`;
    }
  }
  if (status === 401 || status === 403) {
    return "Brave web search authentication failed. Check BRAVE_SEARCH_API_KEY in runtime secrets.";
  }
  if (status === 429) {
    return "Brave web search rate limit exceeded.";
  }
  return describeError(body);
}

function extractBraveErrorMessage(body: Record<string, unknown>): string | null {
  const messages: string[] = [];
  if (typeof body.message === "string") messages.push(body.message);

  const error = body.error;
  if (typeof error === "string") {
    messages.push(error);
  } else if (isRecord(error)) {
    if (typeof error.message === "string") messages.push(error.message);
    if (typeof error.detail === "string") messages.push(error.detail);
    const validationErrors = extractBraveValidationErrors(error);
    messages.push(...validationErrors);
  }

  const unique = Array.from(new Set(messages.map((m) => m.trim()).filter(Boolean)));
  return unique.length > 0 ? unique.join(": ") : null;
}

function extractBraveValidationErrors(error: Record<string, unknown>): string[] {
  const meta = error.meta;
  if (!isRecord(meta) || !Array.isArray(meta.errors)) return [];
  return meta.errors.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const msg = typeof entry.msg === "string" ? entry.msg : null;
    if (!msg) return [];
    const loc = Array.isArray(entry.loc)
      ? entry.loc.filter((part): part is string => typeof part === "string")
      : [];
    const field = loc.length > 0 ? loc.join(".") : null;
    const input =
      typeof entry.input === "string" || typeof entry.input === "number"
        ? ` (received ${JSON.stringify(entry.input)})`
        : "";
    return [`${field ? `${field}: ` : ""}${msg}${input}`];
  });
}
