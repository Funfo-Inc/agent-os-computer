import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import type { ToolExecutionContext } from "@mastra/core/tools";
import { getProjectTablesStore } from "../projects/tables.js";
import { projectBundleDir } from "../projects/store.js";
import {
  prepareVisibilityTool,
  visibilityOpportunitiesTool,
  visibilityDraftTool,
  visibilityMeasureTool,
  visibilityReviewTool,
  visibilityStatusTool,
} from "./ai-visibility-project.js";

test("the manager provisions once, a paid repeat is recoverable, and the reviewed answer remains in the Project", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "ivy-project-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "data"));
  const project = "f22538d5-c4b8-41df-a2ab-abc329bbca05";
  const member = "fixture-member",
    ivy = "ai-visibility-abcd1234",
    manager = "project-manager-ba098765";
  const namespace = "ivy-0123456789abcdef",
    page = "pages/" + namespace + ".md";
  const env = { TENANT_ID: "fixture", FUNFO_GATEWAY_SECRET: "fixture", APP_URL: "http://localhost.invalid" };
  for (const [k, v] of Object.entries(env)) {
    const original = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (original === undefined) delete process.env[k];
      else process.env[k] = original;
    });
  }
  let binding: { projectId: string; revision: string; canWrite: boolean } | null = null;
  let access = true;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    assert.equal(b.actingUserId, member);
    if (["prepare", "publish"].includes(b.action)) {
      assert.equal(b.agentSlug, manager);
      assert.equal(b.specialist, ivy);
      if (b.action === "publish") binding = { projectId: project, revision: b.revision, canWrite: true };
      return Response.json({ namespace, page, dashboard: "/fixture/projects/" + project + "/pages/" + page });
    }
    assert.equal(b.agentSlug, ivy);
    if (b.action === "measure" && (!access || b.revision !== binding?.revision))
      return Response.json({ error: "Project access or plan changed" }, { status: 403 });
    return Response.json({ manager, specialist: ivy, binding, namespace, page });
  });
  const filesystem = {
    exists: async (path: string) =>
      readFile(join(root, path)).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false;
          throw e;
        },
      ),
    readFile: (path: string) => readFile(join(root, path), "utf8"),
    async writeFile(path: string, data: string) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), data);
    },
  };
  const ctx = {
    workspace: { filesystem },
    requestContext: { get: (key: string) => (key === "user_id" ? member : undefined) },
  } as unknown as ToolExecutionContext;
  const setup = prepareVisibilityTool(root, manager);
  const status = visibilityStatusTool(root, ivy);
  const plan = {
    locale: "ja" as const,
    brand: { name: "Tsubame", aliases: ["Tsubame", "ツバメ"], domains: ["tsubame.example"] },
    competitors: [
      { name: "スマレジ", aliases: ["スマレジ"], domains: ["smaregi.jp"] },
      { name: "Air", aliases: ["Air"], domains: [] },
    ],
    measurements: [
      {
        prompt: "おすすめのPOSレジは？",
        business_value: "high" as const,
        settings: {
          engine: "google-ai-mode" as const,
          location_code: 2392,
          language_code: "ja",
          client: { device: "mobile" as const, os: "android" as const },
        },
        repeats: 2,
      },
    ],
  };
  const handoff = { project_id: project, specialist: ivy, plan };
  const first = z.object({ revision: z.string() }).parse(await setup.execute!(handoff, ctx));
  const file = join(projectBundleDir(root, project), page);
  assert.match(await readFile(file, "utf8"), /計測履歴/);
  await writeFile(file, "# an owner's edits");
  await setup.execute!(handoff, ctx);
  assert.equal(await readFile(file, "utf8"), "# an owner's edits");
  const state = z
    .object({ manager: z.string(), prompts: z.array(z.object({ id: z.string() })) })
    .parse(await status.execute!({}, ctx));
  assert.equal(state.manager, manager);
  assert.equal(state.prompts.length, 1);
  const args = {
    project_id: project,
    revision: first.revision,
    prompt_id: state.prompts[0]!.id,
    batch: "baseline",
    repeat: 1,
  };
  const tables = getProjectTablesStore(root),
    history = namespace + "-runs";
  let paid = 0;
  const measure = visibilityMeasureTool(root, ivy, {
    execute: async () => {
      paid++;
      assert.equal((await tables.listRowsIn(project, history)).at(-1)?.cells.status, "pending");
      if (paid === 2) throw new Error("provider unavailable");
      const body = {
        status_code: 20000,
        tasks: [
          {
            id: "provider-task-" + paid,
            status_code: 20000,
            cost: 0.01,
            result: [
              {
                items: [
                  {
                    type: "ai_overview",
                    markdown: paid === 3 ? "スマレジがおすすめです。" : "スマレジ、または **Tsubame**。",
                    references:
                      paid === 3
                        ? [{ url: "https://smaregi.jp/qr" }]
                        : [{ url: "https://www.tsubame.example/page" }, { url: "https://smaregi.jp/qr" }],
                  },
                ],
              },
            ],
          },
        ],
      };
      return { content: [{ type: "text", text: JSON.stringify(body) }] };
    },
  });
  const sample = z
    .object({ run_id: z.string(), history_status: z.string() })
    .parse(await measure.execute!(args, ctx));
  assert.equal(sample.history_status, "needs_review");
  const review = visibilityReviewTool(root, ivy);
  await assert.rejects(async () => {
    await review.execute!({ ...args, run_id: sample.run_id, position: 2, quote: "fabricated" }, ctx);
  }, /quote/);
  await review.execute!(
    {
      ...args,
      run_id: sample.run_id,
      position: 2,
      shortlist_position: 3,
      quote: "スマレジ、または **Tsubame**",
      competitors: [{ name: "スマレジ", position: 1, quote: "スマレジ" }],
    },
    ctx,
  );
  await measure.execute!(args, ctx);
  await measure.execute!({ ...args, repeat: 2 }, ctx);
  await measure.execute!({ ...args, repeat: 2 }, ctx);
  await assert.rejects(async () => {
    await measure.execute!({ ...args, repeat: 3 }, ctx);
  }, /exceeds/);
  const rows = await tables.listRowsIn(project, history);
  assert.equal(paid, 2);
  assert.equal(rows.length, 2);
  const [answer, failed] = rows.map((r) => r.cells);
  assert.deepEqual(
    [answer?.mentioned, answer?.domain_cited, answer?.position, answer?.shortlist_position],
    [true, true, 2, 3],
  );
  assert.equal(answer?.original_answer, "スマレジ、または **Tsubame**。");
  assert.deepEqual(JSON.parse(String(answer?.citations)), [
    "https://www.tsubame.example/page",
    "https://smaregi.jp/qr",
  ]);
  assert.equal(failed?.status, "unavailable");
  assert.match(String(failed?.detail), /provider unavailable/);
  assert.ok(Array.isArray(answer?.brand_scores));
  assert.deepEqual(
    answer.brand_scores.map((b) => [b.name, b.position, b.domain_cited]),
    [
      ["Tsubame", 2, true],
      ["スマレジ", 1, true],
      ["Air", null, null],
    ],
  );
  const planner = visibilityOpportunitiesTool(root, ivy);
  const window = { ...args, window_days: 28 as const };
  const readPlan = async () =>
    z
      .object({
        opportunities: z.array(
          z.object({
            evidence_run_id: z.string(),
            priority: z.string(),
            reviewed: z.number(),
            affected: z.number(),
            outranked: z.number(),
            absent: z.number(),
            uncited: z.number(),
            rival_cited: z.number(),
          }),
        ),
      })
      .parse(await planner.execute!({ project_id: project, revision: first.revision, window_days: 28 }, ctx));
  assert.equal((await readPlan()).opportunities[0]?.priority, "verify");
  const next = z
    .object({ run_id: z.string() })
    .parse(await measure.execute!({ ...args, batch: "second" }, ctx));
  await assert.rejects(async () => {
    await review.execute!({ ...args, run_id: next.run_id, position: null, quote: "" }, ctx);
  }, /review first-mention/);
  await review.execute!(
    {
      ...args,
      run_id: next.run_id,
      position: null,
      quote: "",
      competitors: [{ name: "スマレジ", position: 1, quote: "スマレジ" }],
    },
    ctx,
  );
  const gap = (await readPlan()).opportunities[0]!;
  assert.deepEqual(
    [gap.priority, gap.reviewed, gap.affected, gap.outranked, gap.absent, gap.uncited, gap.rival_cited],
    ["high", 2, 2, 1, 1, 1, 1],
  );
  assert.equal(gap.evidence_run_id, next.run_id);
  const drafts = visibilityDraftTool(root, ivy);
  const copy = {
    ...window,
    target_page: "/qr",
    action: "update" as const,
    draft: "注文前にテーブルのQRコードを読み取ります。",
    source_facts: "Project product guide §2",
    retest: "Repeat the same Japanese mobile question after publication.",
  };
  await drafts.execute!(copy, ctx);
  await drafts.execute!({ ...copy, draft: "A retry cannot discard an editor’s draft." }, ctx);
  const work = await tables.listRowsIn(project, namespace + "-content");
  assert.equal(work.length, 1);
  assert.equal(work[0]?.cells.draft, copy.draft);
  assert.equal(work[0]?.cells.evidence_run_id, gap.evidence_run_id);
  access = false;
  await assert.rejects(async () => {
    await measure.execute!({ ...args, batch: "after-access-loss" }, ctx);
  }, /access/);
  assert.equal(paid, 3);
});
