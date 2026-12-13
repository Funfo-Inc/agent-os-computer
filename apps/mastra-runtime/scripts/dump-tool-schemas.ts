// Records the tool schemas a model provider receives for every runtime tool,
// through the real Agent → schema-compat → AI SDK path, for one model of each
// family. Run it before and after a dependency upgrade and `diff` the two
// files (docs/mastra-core-upgrade.md): a zod or schema-compat change shows up
// here and nowhere else, and one schema a provider rejects fails every turn of
// every agent holding that tool.
//
//   TENANT_ID=t FUNFO_GATEWAY_SECRET=x MASTRA_ROOT=<empty dir> PORT=18080 \
//     node --import tsx scripts/dump-tool-schemas.ts <out.json>
//
// No model is called: a mock model records what it was handed.
import { writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) {
  console.error("usage: dump-tool-schemas.ts <out.json>");
  process.exit(64);
}

const { resolveToolsByName, knownRuntimeToolIds } = await import("../src/tools.js");
const { Agent } = await import("@mastra/core/agent");
const { MockLanguageModelV3 } = await import("ai/test");

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

// The 管理者's slug, so the admin-only tools resolve too.
const tools = resolveToolsByName([...knownRuntimeToolIds()], { agentSlug: "administrator" });
console.error(`tools resolved: ${Object.keys(tools).length} of ${knownRuntimeToolIds().size}`);

const families = [
  { provider: "openai.responses", modelId: "gpt-6.1-terra" },
  { provider: "anthropic.messages", modelId: "claude-sonnet-5-5" },
  { provider: "google.generative-ai", modelId: "gemini-3-pro" },
];

/** Object keys in a fixed order, so two dumps diff line by line. Arrays keep theirs. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([key, inner]) => [key, sorted(inner)]));
  }
  return value;
}

const dump: Record<string, unknown> = {};
for (const family of families) {
  let captured: unknown[] | undefined;
  const model = new MockLanguageModelV3({
    provider: family.provider,
    modelId: family.modelId,
    doStream: async (options: { tools?: unknown[] }) => {
      captured = options.tools;
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({ type: "text-delta", id: "t", delta: "ok" });
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
            controller.close();
          },
        }),
      };
    },
  } as never);
  const agent = new Agent({ id: "dump", name: "Dump", instructions: "x", model, tools } as never);
  const output = await agent.stream("hi", { maxSteps: 1 } as never);
  await output.consumeStream();
  const byName: Record<string, unknown> = {};
  for (const tool of (captured ?? []) as Array<{ name: string }>) byName[tool.name] = tool;
  dump[`${family.provider}/${family.modelId}`] = byName;
  console.error(`${family.provider}: ${Object.keys(byName).length} tools sent`);
}

writeFileSync(out, `${JSON.stringify(sorted(dump), null, 2)}\n`);
process.exit(0);
