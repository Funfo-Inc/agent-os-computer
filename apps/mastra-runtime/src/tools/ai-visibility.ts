import { createHash } from "node:crypto";
import { createTool, type ToolExecutionContext } from "@mastra/core/tools";
import { z } from "zod";

import { resolveWorkspaceIdentity } from "../workspace-scope.js";
import { isRecord } from "./common.js";

const locale = {
  location_code: z.number().int().positive(),
  language_code: z.string().min(2).max(12),
};
const googleDevice = z.discriminatedUnion("device", [
  z.strictObject({ device: z.literal("mobile"), os: z.enum(["android", "ios"]) }),
  z.strictObject({ device: z.literal("desktop"), os: z.enum(["windows", "macos"]) }),
]);
export const visibilitySettings = z.discriminatedUnion("engine", [
  z.strictObject({ engine: z.literal("chatgpt-search"), ...locale, force_web_search: z.boolean() }),
  z.strictObject({ engine: z.literal("google-ai-mode"), ...locale, client: googleDevice }),
  z.strictObject({ engine: z.literal("claude-web-search"), model_name: z.string().min(1).max(100), web_search_country_iso_code: z.string().regex(/^[A-Z]{2}$/) }),
]);
const captureInput = z.object({
  prompt: z.string().min(1).describe("Verbatim prompt. ChatGPT supports up to 2000 characters, Google 700 and Claude 500."),
  settings: visibilitySettings,
  batch: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/).describe("Stable measurement batch, e.g. store-pos-2026-12-02. Reuse on resume."),
  repeat: z.number().int().positive().describe("Repeat number within the batch for this exact prompt and settings, starting at 1."),
});
export type Capture = z.infer<typeof captureInput>;
const captureResult = z.object({
  path: z.string(),
  status: z.enum(["received", "in_progress", "already_recorded", "unavailable"]),
  note: z.string().optional(),
});

export function visibilityRequest({ prompt, settings }: Capture) {
  const maxLength = { "claude-web-search": 500, "google-ai-mode": 700, "chatgpt-search": 2000 }[settings.engine];
  if (!prompt.trim() || [...prompt].length > maxLength) {
    throw new Error(`Use a nonempty prompt of at most ${maxLength} characters for ${settings.engine}.`);
  }
  if (settings.engine === "claude-web-search") {
    const { model_name, web_search_country_iso_code } = settings;
    return {
      path: "/v3/ai_optimization/claude/llm_responses/live",
      data: [{ user_prompt: prompt, model_name, web_search_country_iso_code, web_search: true, force_web_search: true }],
    };
  }
  // Both keyword endpoints decode '+' and percent escapes before submitting the prompt.
  const keyword = prompt.replaceAll("%", "%25").replaceAll("+", "%2B");
  const { location_code, language_code } = settings;
  if (settings.engine === "google-ai-mode") {
    return {
      path: "/v3/serp/google/ai_mode/live/advanced",
      data: [{ keyword, location_code, language_code, ...settings.client }],
    };
  }
  return {
    path: "/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced",
    data: [{ keyword, location_code, language_code, force_web_search: settings.force_web_search }],
  };
}

type Upstream = (args: Record<string, unknown>, context?: ToolExecutionContext) => Promise<unknown>;
const activeCaptures = new Set<string>();

export type VisibilityJournal = {
  folder: string;
  claim(path: string, at: string): Promise<boolean>;
  sync(path: string, record: Record<string, unknown>): Promise<void>;
};

/** Call the attached MCP tool with its existing per-agent OAuth session. Keep
 * the full provider envelope on disk before a tool result can be truncated. */
export async function collectVisibility(upstream: unknown, agentSlug: string, input: Capture,
  context?: ToolExecutionContext, journal?: VisibilityJournal): Promise<z.infer<typeof captureResult>> {
  if (!isRecord(upstream) || typeof upstream.execute !== "function") throw new Error("Connect DataForSEO to Ivy before measuring.");
  const request: Upstream = upstream.execute.bind(upstream);
  const fs = context?.workspace?.filesystem;
  const identity = resolveWorkspaceIdentity(context?.requestContext);
  if (!fs || !identity || !context?.requestContext?.get("user_id")) throw new Error("Capture requires a member's workspace.");
  const api = visibilityRequest(input);
  const signature = createHash("sha256").update(JSON.stringify(api)).digest("hex").slice(0, 24);
  const path = `users/${identity.workspaceUser}/workspace/ai-visibility/${journal ? journal.folder + "/" : ""}${input.batch}/${signature}-${input.repeat}.json`;
  const key = agentSlug + "/" + path;
  if (activeCaptures.has(key)) return { path, status: "in_progress" };
  activeCaptures.add(key);
  try {
    if (await fs.exists(path)) {
      if (journal) {
        const saved = await fs.readFile(path, { encoding: "utf8" });
        await journal.sync(path, JSON.parse(String(saved)));
      }
      return { path, status: "already_recorded", note: "Inspect the saved record, including its status." };
    }
    const record = { ...input, api, started_at: new Date().toISOString() };
    if (journal && !await journal.claim(path, record.started_at)) {
      return { path, status: "already_recorded", note: "This paid slot already exists in Run history." };
    }
    const save = async (data: object) => {
      const saved = { ...record, ...data };
      await fs.writeFile(path, JSON.stringify(saved), { recursive: true });
      if (journal) await journal.sync(path, saved);
    };
    // A lost connection or process restart after dispatch can still cost money.
    // A pending slot is evidence of that attempt and cannot dispatch twice.
    await save({ status: "pending" });
    let response: unknown;
    try {
      const result = await request({ ...api, method: "POST", noAiMode: true }, context);
      if (!isRecord(result) || !Array.isArray(result.content)) throw new Error("Unexpected MCP response");
      const block = result.content.at(-1);
      if (!isRecord(block) || block.type !== "text" || typeof block.text !== "string") throw new Error("Missing response body");
      response = JSON.parse(block.text);
      if (result.isError && !(isRecord(response) && Array.isArray(response.tasks))) throw new Error("DataForSEO rejected the request");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Capture failed";
      await save({ status: "unavailable", detail: detail.slice(0, 400) });
      return { path, status: "unavailable", note: "Inspect the failed attempt before starting a new paid repeat." };
    }
    await save({ status: "received", response });
    return { path, status: "received" };
  } finally {
    activeCaptures.delete(key);
  }
}

export function visibilityTool(upstream: unknown, agentSlug: string) {
  if (!isRecord(upstream) || typeof upstream.execute !== "function") return undefined;
  return createTool({
    id: "ai_visibility_capture",
    description: "Collect one paid, ad hoc AI search answer through DataForSEO. For a tracking Project or a scheduled batch, use ai_visibility_measure instead.",
    inputSchema: captureInput,
    outputSchema: captureResult,
    execute: (input, context) => collectVisibility(upstream, agentSlug, input, context),
  });
}
