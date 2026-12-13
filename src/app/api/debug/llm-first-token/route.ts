import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { secretsMatch } from "@/lib/api/runtime-auth-decision";
import { LARK_SYSTEM_PROMPT } from "@/lib/debug/lark-system-prompt";
import { runFirstTokenBattery } from "@/lib/debug/llm-first-token";

// Run on Node (not Edge) so undici/streaming behaves like the runtime, and give
// the function room to sit through a (potential) ~70s hang without the platform
// killing it first.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Debug-only: measure first reasoning/text token latency to OpenAI + Anthropic
 * FROM VERCEL'S EGRESS (this function), sending the real `lark` system prompt.
 * Compare against the same probe run on the agent computer to isolate where the ~70s
 * stall lives.
 *
 * Auth: `x-debug-token: <RUNTIME_GATEWAY_SECRET>` — header only. The `?token=`
 * query form was removed: query strings are recorded in access logs, proxy
 * logs, browser history and outbound `Referer` headers, so accepting the
 * platform secret there disclosed the very credential it guards.
 *
 * Query params:
 *   - include128k   "0" to skip the max_tokens=128000 trace-value probe (default on)
 *   - timeoutMs     per-probe abort budget (default 75000)
 *   - prompt        "trivial" to use a tiny system prompt instead of the lark one
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const env = serverEnv();
  const url = new URL(req.url);
  const token = req.headers.get("x-debug-token");
  if (!secretsMatch(token, env.runtimeGatewaySecret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const include128k = url.searchParams.get("include128k") !== "0";
  const timeoutMs = Number(url.searchParams.get("timeoutMs") ?? "75000") || 75_000;
  const useTrivial = url.searchParams.get("prompt") === "trivial";
  const systemPrompt = useTrivial
    ? "You are a helpful assistant. Keep answers short."
    : LARK_SYSTEM_PROMPT;

  const battery = await runFirstTokenBattery({
    openaiApiKey: env.openaiApiKey,
    anthropicApiKey: env.anthropicApiKey,
    systemPrompt,
    timeoutMs,
    includeTraceMaxTokens: include128k,
  });

  return NextResponse.json(
    {
      origin: {
        where: "vercel-function",
        vercelEnv: process.env.VERCEL_ENV ?? null,
        vercelRegion: process.env.VERCEL_REGION ?? null,
        appUrl: env.appUrl,
      },
      promptKind: useTrivial ? "trivial" : "lark-system-prompt",
      systemPromptChars: battery.systemPromptChars,
      anthropicConfigured: env.anthropicApiKey !== null,
      results: battery.results,
    },
    { status: 200 },
  );
}
