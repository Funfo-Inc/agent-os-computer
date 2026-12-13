import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { ToolExecutionContext } from "@mastra/core/tools";

import { visibilityTool } from "./ai-visibility.js";

const scorer = fileURLToPath(new URL("../../default-skills/ai-visibility/scripts/visibility.py", import.meta.url));
const common = { prompt: "おすすめは？", batch: "weekly-1", repeat: 1 };
const locale = { location_code: 2392, language_code: "ja" };
const jp = { engine: "chatgpt-search" as const, ...locale, force_web_search: false };

function envelope(id: string, result: object | null) {
  return { status_code: 20000, tasks: [{ id, status_code: result ? 20000 : 40101, cost: 0.004, result: result ? [result] : null }] };
}

test("a paid slot captures the entire response once and the dashboard scores the referenced evidence", async () => {
  const dir = await mkdtemp(join(tmpdir(), "visibility-test-"));
  try {
    const filesystem = {
      exists: async (p: string) => readFile(join(dir, p)).then(() => true, (e) => { if (e.code === "ENOENT") return false; throw e; }),
      async writeFile(p: string, content: string) {
        await mkdir(dirname(join(dir, p)), { recursive: true });
        await writeFile(join(dir, p), content);
      },
    };
    const ctx = { workspace: { filesystem }, requestContext: { get: (key: string) => key === "user_id" ? "member" : undefined } } as unknown as ToolExecutionContext;
    const calls: Record<string, unknown>[] = [];
    const body = [
      envelope("chat", { markdown: "Alpha or **Ｔｓｕｂａｍｅ**. <script>alert(1)</script>", sources: [{ url: "https://own.tsubame.example/a" }], search_results: [{ url: "https://elsewhere.jp" }] }),
      envelope("google", { items: [{ type: "ai_overview", markdown: "Alpha [tsubame.example](https://tsubame.example)", references: [], items: [{ references: [{ url: "https://tsubame.example/b" }] }] }] }),
      envelope("claude", { items: [{ type: "message", sections: [{ type: "text", text: "ツバメ", annotations: [{ url: "https://nottsubame.example/" }] }] }], search_results: [{ url: "https://tsubame.example" }] }),
      envelope("missing", null),
    ];
    const tool = visibilityTool({ execute: async (args: Record<string, unknown>) => {
      calls.push(args);
      return { content: [{ type: "text", text: JSON.stringify(body[calls.length - 1]) }] };
    } }, "ivy");
    assert.ok(tool?.execute);
    const run = async (input: Parameters<typeof tool.execute>[0]) => {
      const saved = await tool.execute!(input, ctx);
      assert.ok(saved && "path" in saved);
      return saved;
    };
    const [first, race] = await Promise.all([run({ ...common, settings: jp }), run({ ...common, settings: jp })]);
    assert.deepEqual([first.status, race.status].sort(), ["in_progress", "received"]);
    assert.equal((await run({ ...common, settings: jp })).status, "already_recorded");
    const google = await run({ ...common, settings: { engine: "google-ai-mode", ...locale, client: { device: "mobile", os: "android" } } });
    const claude = await run({ ...common, settings: { engine: "claude-web-search", web_search_country_iso_code: "JP", model_name: "from-provider-model-list" } });
    const missing = await run({ ...common, settings: jp, repeat: 2 });
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[0]?.data, [{ keyword: common.prompt, ...locale, force_web_search: false }]);
    assert.deepEqual(calls[1]?.data, [{ keyword: common.prompt, ...locale, device: "mobile", os: "android" }]);
    assert.deepEqual(calls[2]?.data, [{ user_prompt: common.prompt, web_search_country_iso_code: "JP", model_name: "from-provider-model-list", web_search: true, force_web_search: true }]);
    assert.ok(calls.every(c => c.noAiMode === true && c.method === "POST"));
    const brand = join(dir, "brand.json"), reviews = join(dir, "reviews.json"), html = join(dir, "report.html");
    await writeFile(brand, JSON.stringify({ aliases: ["tsubame", "ツバメ"], domains: ["tsubame.example"] }));
    await writeFile(reviews, JSON.stringify({ chat: { position: 2, shortlist_position: 3, quote: "Ｔｓｕｂａｍｅ" }, claude: { position: 1, quote: "ツバメ" } }));
    const files = [first, google, claude, missing, first].map(r => join(dir, r.path));
    const json = execFileSync("python3", ["-B", scorer, "report", "--brand", brand, "--reviews", reviews, "--html", html, "--locale", "ja", "--timezone", "Asia/Tokyo", ...files], { encoding: "utf8" });
    const { summary, by_configuration } = JSON.parse(json);
    assert.equal(by_configuration.length, 3);
    assert.deepEqual([summary.attempts, summary.answers, summary.missing], [4, 3, 1]);
    assert.deepEqual([summary.mentions_pct, summary.citations_pct, summary.first_pct, summary.average_mention_position], [66.7, 66.7, 33.3, 1.5]);
    const document = await readFile(html, "utf8");
    assert.match(document, /ブランド言及率/);
    assert.match(document, /&lt;script&gt;/);
    assert.doesNotMatch(document, /<script>alert/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
