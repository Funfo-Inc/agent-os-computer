import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { getProjectIndexStore, ProjectWriteConflictError } from "../projects/store.js";
import { getProjectTablesStore } from "../projects/tables.js";
import {
  collectVisibility,
  visibilityRequest,
  visibilitySettings,
  type Capture,
  type VisibilityJournal,
} from "./ai-visibility.js";
import { postProjectCallback } from "./project-admin.js";

const skill = new URL("../../default-skills/ai-visibility/", import.meta.url);
const digest = (input: unknown) =>
  createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 24);
const brandSchema = z.object({
  name: z.string().trim().min(1),
  aliases: z.array(z.string().trim().min(1)).min(1),
  domains: z.array(z.string().trim().min(1)).min(1),
});
const competitorSchema = brandSchema.extend({
  aliases: z.array(z.string().trim().min(1)),
  domains: z.array(z.string().trim().min(1)).describe("Verified owned domains; leave empty when unknown."),
});
const businessValue = z.enum(["high", "normal", "low"]);
const tracked = z.object({
  business_value: businessValue
    .optional()
    .describe("The importance of this question to the customer’s buying decision."),
  prompt: z.string().min(1),
  settings: visibilitySettings,
  repeats: z.number().int().positive(),
});
export const planSchema = z.object({
  brand: brandSchema,
  competitors: z.array(competitorSchema).max(20).optional(),
  locale: z.enum(["en", "ja", "zh-CN"]),
  measurements: z.array(tracked).min(1).max(100),
});
type Plan = z.infer<typeof planSchema>;
type Brand = Plan["brand"];
const route = "/api/runtime/specialist-setup";
const bindingSchema = z.object({
  projectId: z.string().uuid(),
  revision: z.string().regex(/^[a-f0-9]{24}$/),
  canWrite: z.boolean(),
});
const statusSchema = z.object({
  manager: z.string(),
  specialist: z.string(),
  namespace: z.string().regex(/^ivy-[a-f0-9]{16}$/),
  page: z.string(),
  binding: bindingSchema.nullable(),
});
const scope = { project_id: z.string().uuid(), revision: bindingSchema.shape.revision };
const titles = {
  en: ["Visibility dashboard", "Tracked prompts", "Run history", "Content drafts"],
  ja: ["AI検索ダッシュボード", "計測する質問", "計測履歴", "コンテンツ草稿"],
  "zh-CN": ["AI 搜索分析仪表板", "跟踪的问题", "采集历史", "内容草稿"],
} as const;
const draftFields = [
  "prompt",
  "priority",
  "target_page",
  "action",
  "draft",
  "source_facts",
  "evidence_run_id",
  "reviewed:number",
  "affected:number",
  "window_days:number",
  "assessed_at",
  "status",
  "retest",
  "engine",
  "settings",
  "revision",
];
const gapWindow = z
  .union([z.literal(7), z.literal(28), z.literal(0)])
  .describe("UTC window in days; zero means all saved history for this plan.");
const gapSql = () => readFile(new URL("assets/content-gaps.sql", skill), "utf8");
const promptFields = [
  "prompt",
  "engine",
  "repeats:number",
  "brand",
  "aliases",
  "domains",
  "competitors",
  "business_value",
  "settings",
  "revision",
];
const runFields = [
  "prompt",
  "engine",
  "started_at",
  "status",
  "batch",
  "repeat:number",
  "mentioned:checkbox",
  "domain_cited:checkbox",
  "position:number",
  "shortlist_position:number",
  "quote",
  "brand_scores",
  "original_answer",
  "citations",
  "task_id",
  "cost_usd:number",
  "detail",
  "brand",
  "settings",
  "revision",
  "path",
];
const fields = (spec: string[]) =>
  spec.map((field) => {
    const [name, type = "text"] = field.split(":");
    return { name: name!, type };
  });
async function insertOnce(
  root: string,
  project: string,
  table: string,
  id: string,
  cells: Record<string, unknown>,
  actor: string,
) {
  const store = getProjectTablesStore(root);
  try {
    await store.addRowIn(project, table, { id, cells, actor, actorKind: "agent" });
    return true;
  } catch (error) {
    if (!(await store.getRowIn(project, table, id))) throw error;
    return false;
  }
}

export function planRevision(plan: Plan) {
  const names = new Set<string>();
  for (const brand of [plan.brand, ...(plan.competitors ?? [])]) {
    const name = brand.name.normalize("NFKC").toLowerCase();
    if (names.has(name)) throw new Error("Use distinct names for the tracked brand and each competitor.");
    names.add(name);
  }
  const keys = new Set<string>();
  for (const row of plan.measurements) {
    const request = visibilityRequest({ ...row, repeat: 1, batch: "setup" });
    const key = digest(request);
    if (keys.has(key)) throw new Error("Combine duplicate prompt and engine settings into one repeat count.");
    keys.add(key);
  }
  return digest(plan);
}

function promptId(
  ns: string,
  revision: string,
  row: z.infer<typeof tracked>,
  brand: Brand,
  competitors: Brand[] = [],
) {
  return digest([
    ns,
    revision,
    row.prompt,
    row.settings,
    row.repeats,
    brand.name,
    brand.aliases,
    brand.domains,
    ...(competitors.length ? [competitors] : []),
    ...(row.business_value ? [row.business_value] : []),
  ]);
}

export async function seedVisibilityProject(
  root: string,
  project: string,
  ns: string,
  actor: string,
  plan: Plan,
) {
  const revision = planRevision(plan);
  const [title, prompts, runs, drafts] = titles[plan.locale];
  const by = { actor, actorKind: "agent" as const };
  const tables = getProjectTablesStore(root);
  const index = getProjectIndexStore(root);
  await tables.createTableIn(project, {
    id: ns + "-prompts",
    title: prompts,
    fields: fields(promptFields),
    ...by,
  });
  await tables.createTableIn(project, { id: ns + "-runs", title: runs, fields: fields(runFields), ...by });
  await tables.createTableIn(project, {
    id: ns + "-content",
    title: drafts,
    fields: fields(draftFields),
    ...by,
  });
  for (const item of plan.measurements) {
    const id = promptId(ns, revision, item, plan.brand, plan.competitors);
    const cells = {
      ...item,
      engine: item.settings.engine,
      settings: JSON.stringify(item.settings),
      revision,
      brand: plan.brand.name,
      aliases: JSON.stringify(plan.brand.aliases),
      domains: JSON.stringify(plan.brand.domains),
      competitors: JSON.stringify(plan.competitors ?? []),
    };
    if (!(await insertOnce(root, project, ns + "-prompts", id, cells, actor))) {
      const saved = await tables.getRowIn(project, ns + "-prompts", id);
      if (!saved || Object.entries(cells).some(([key, value]) => saved.cells[key] !== value)) {
        await tables.updateRowIn(project, ns + "-prompts", id, { cells, ...by });
      }
    }
  }
  const asset = "assets/" + ns + "-comparison.html";
  const source = await readFile(new URL("assets/project-dashboard.html", skill), "utf8");
  const gapTemplate = await gapSql();
  const result = await index.writeAssetIn(
    project,
    asset,
    Buffer.from(
      source
        .replace('"__GAP_QUERY__"', () => JSON.stringify(gapTemplate))
        .replaceAll("__NAMESPACE__", ns)
        .replaceAll("__LOCALE__", plan.locale),
    ),
    { ...by, createOnly: true },
  );
  if (!result.ok && result.reason !== "already-exists")
    throw new Error("Dashboard could not be saved: " + result.reason);
  const page = "pages/" + ns + ".md";
  const tableLinks = `[${prompts}](table:${ns}-prompts)\n\n[${runs}](table:${ns}-runs)`;
  const embed = (path: string) => `[${title}](html:${path}?table=${ns}-runs&table=${ns}-prompts&height=650)`;
  const body = `${embed(asset)}\n\n${tableLinks}\n\n[${drafts}](table:${ns}-content)\n`;
  const existing = await index.readIn(project, page);
  // Only advance the original generated Page. The earlier asset stays in Dashboards.
  const legacyBody = `${embed("assets/" + ns + ".html")}\n\n${tableLinks}`;
  if (!existing || existing.body.trim() === legacyBody) {
    try {
      await index.upsertPageIn(project, {
        ...by,
        path: page,
        expectedHash: existing?.hash ?? null,
        frontmatter: existing?.frontmatter ?? { type: "Page", title },
        body,
      });
    } catch (error) {
      if (!(error instanceof ProjectWriteConflictError && error.currentHash)) throw error;
    }
  }
  return { page, revision };
}

export function prepareVisibilityTool(root: string, manager: string) {
  return createTool({
    id: "ai_visibility_prepare_project",
    description:
      "Finish Ivy's agreed setup as the person's Project Manager. First select the agreed Project or create it with project_manage and add the specified Ivy as contributor. Pass Ivy's exact plan. Creates the dashboard and Tables, then returns the link. Safe to resume. No search samples are purchased.",
    inputSchema: z.object({ project_id: scope.project_id, specialist: z.string(), plan: planSchema }),
    execute: async ({ project_id, specialist, plan }, context) => {
      const payload = { agentSlug: manager, projectId: project_id, specialist, revision: planRevision(plan) };
      const call = (action: string) =>
        postProjectCallback("ai_visibility_prepare_project", route, context, { action, ...payload });
      const { namespace } = statusSchema.pick({ namespace: true }).parse(await call("prepare"));
      const { page } = await seedVisibilityProject(root, project_id, namespace, manager, plan);
      const { dashboard } = z.object({ dashboard: z.string() }).parse(await call("publish"));
      // Selecting an earlier saved plan makes it the dashboard default again.
      const prompt = promptId(
        namespace,
        payload.revision,
        plan.measurements[0]!,
        plan.brand,
        plan.competitors,
      );
      await getProjectTablesStore(root).updateRowIn(project_id, namespace + "-prompts", prompt, {
        actor: manager,
        actorKind: "agent",
        cells: { selected_at: new Date().toISOString() },
      });
      return { project_id, page, revision: payload.revision, dashboard };
    },
  });
}

async function projectStatus(
  context: unknown,
  actor: string,
  required?: { project_id: string; revision: string },
) {
  return statusSchema.parse(
    await postProjectCallback(
      "ai_visibility_project",
      route,
      context,
      required
        ? { action: "measure", agentSlug: actor, projectId: required.project_id, revision: required.revision }
        : { action: "status", agentSlug: actor },
    ),
  );
}

export function visibilityStatusTool(root: string, actor: string) {
  return createTool({
    id: "ai_visibility_project",
    description:
      "Read your installed specialist slug, the person's own Project Manager slug and current tracking plan. Use before setup, editing or running scheduled measurements.",
    inputSchema: z.object({}),
    execute: async (_, context) => {
      const state = await projectStatus(context, actor);
      if (!state.binding) return { ...state, prompts: [] };
      const { projectId, revision } = state.binding;
      const table = state.namespace + "-prompts";
      const { rows } = await getProjectTablesStore(root).queryIn(
        projectId,
        `SELECT id, cells FROM rows WHERE table_id = '${table}' AND json_extract(cells,'$.revision') = '${revision}' ORDER BY created_at, id LIMIT 100`,
        100,
      );
      return { ...state, prompts: rows.map(([id, cells]) => ({ id, ...JSON.parse(String(cells)) })) };
    },
  });
}

// Run only the scorer shipped in the image. Saved answers and reviews are data on stdin.
function projectScore(payload: object): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const process = execFile(
      "python3",
      ["-I", "-B", fileURLToPath(new URL("scripts/visibility.py", skill)), "project"],
      { maxBuffer: 32 * 1024 * 1024, timeout: 30_000 },
      (error, stdout, stderr) => {
        if (error) return reject(new Error(stderr.trim() || error.message));
        try {
          resolve(JSON.parse(stdout));
        } catch (err) {
          reject(err);
        }
      },
    );
    process.stdin!.on("error", reject);
    process.stdin!.end(JSON.stringify(payload));
  });
}

type TrackingSlot = {
  project: string;
  ns: string;
  revision: string;
  promptId: string;
  brand: Brand;
  competitors: Brand[];
  businessValue?: string;
};
export function visibilityJournal(root: string, actor: string, slot: TrackingSlot, input: Capture) {
  const { project, ns, revision, promptId, brand, competitors } = slot;
  const table = ns + "-runs";
  const id = digest([ns, revision, promptId, input.batch, input.repeat]);
  const tables = getProjectTablesStore(root);
  const journal: VisibilityJournal = {
    folder: project + "/" + ns + "/" + revision + "/" + promptId,
    claim: (path, at) =>
      insertOnce(
        root,
        project,
        table,
        id,
        {
          ...input,
          path,
          started_at: at,
          revision,
          brand: brand.name,
          prompt_id: promptId,
          business_value: slot.businessValue ?? "normal",
          competitors: JSON.stringify(competitors),
          settings: JSON.stringify(input.settings),
          aliases: JSON.stringify(brand.aliases),
          domains: JSON.stringify(brand.domains),
          engine: input.settings.engine,
          status: "pending",
        },
        actor,
      ),
    sync: async (path, capture) => {
      if (capture.status === "pending") return;
      const row = await tables.getRowIn(project, table, id);
      if (!row) throw new Error("The attempt is missing from Run history.");
      if (row.cells.status !== "pending") return;
      const scored = await projectScore({ capture, path, brand, competitors });
      await tables.updateRowIn(project, table, id, {
        actor,
        actorKind: "agent",
        cells: {
          ...scored,
          settings: JSON.stringify(input.settings),
          citations: JSON.stringify(scored.citations ?? []),
        },
      });
    },
  };
  return { id, journal };
}

export function visibilityMeasureTool(root: string, actor: string, upstream: unknown) {
  return createTool({
    id: "ai_visibility_measure",
    description:
      "Collect one paid repeat of an approved Project prompt and record the attempt, full answer and citations in Run history. Reuse the same batch and repeat to resume. Review a needs_review result with ai_visibility_review.",
    inputSchema: z.object({
      ...scope,
      prompt_id: z.string().regex(/^[a-f0-9]{24}$/),
      batch: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
      repeat: z.number().int().positive(),
    }),
    execute: async (args, context) => {
      const { namespace: ns } = await projectStatus(context, actor, args);
      const tables = getProjectTablesStore(root);
      const project = args.project_id;
      const row = await tables.getRowIn(project, ns + "-prompts", args.prompt_id);
      if (!row || row.cells.revision !== args.revision)
        throw new Error("Unknown prompt for this tracking plan.");
      const item = tracked.parse({ ...row.cells, settings: JSON.parse(String(row.cells.settings)) });
      if (args.repeat > item.repeats) throw new Error("Repeat exceeds the agreed tracking plan.");
      const brand = brandSchema.parse({
        name: row.cells.brand,
        aliases: JSON.parse(String(row.cells.aliases)),
        domains: JSON.parse(String(row.cells.domains)),
      });
      const competitors = z.array(competitorSchema).parse(JSON.parse(String(row.cells.competitors ?? "[]")));
      if (promptId(ns, args.revision, item, brand, competitors) !== args.prompt_id) {
        throw new Error(
          "The tracked settings were edited. Confirm the revised plan in setup before measuring.",
        );
      }
      const input = { prompt: item.prompt, settings: item.settings, batch: args.batch, repeat: args.repeat };
      const { journal, id } = visibilityJournal(
        root,
        actor,
        {
          project,
          ns,
          brand,
          competitors,
          businessValue: item.business_value,
          revision: args.revision,
          promptId: args.prompt_id,
        },
        input,
      );
      const saved = await collectVisibility(upstream, actor, input, context, journal);
      const result = await tables.getRowIn(project, ns + "-runs", id);
      return {
        ...saved,
        run_id: id,
        history_status: result?.cells.status,
        answer: result?.cells.answer,
        competitors: competitors.map((b) => b.name),
        citations: result?.cells.citations,
      };
    },
  });
}

async function contentOpportunities(
  root: string,
  project: string,
  ns: string,
  revision: string,
  days: number,
) {
  // Namespace and revision are validated by projectStatus. The window is an enumerated tool input.
  const sql = (await gapSql())
    .replaceAll("__NAMESPACE__", ns)
    .replaceAll("__REVISION__", revision)
    .replaceAll("__DAYS__", String(days));
  const { columns, rows } = await getProjectTablesStore(root).queryIn(project, sql, 100);
  return rows.map((row) => Object.fromEntries(columns.map((name, index) => [name, row[index]])));
}

export function visibilityOpportunitiesTool(root: string, actor: string) {
  return createTool({
    id: "ai_visibility_content_plan",
    description:
      "Rank content gaps using reviewed answers for this plan. Count repeated gaps, competitor citations and earlier placements for identical prompt and engine settings. Each opportunity identifies a saved answer in Run history. A verify item needs more evidence.",
    inputSchema: z.object({ ...scope, window_days: gapWindow }),
    execute: async (args, context) => {
      const state = await projectStatus(context, actor);
      if (state.binding?.projectId !== args.project_id || state.binding.revision !== args.revision)
        throw new Error("Choose the current tracking plan.");
      return {
        window_days: args.window_days,
        history_table: state.namespace + "-runs",
        drafts_table: state.namespace + "-content",
        opportunities: await contentOpportunities(
          root,
          args.project_id,
          state.namespace,
          args.revision,
          args.window_days,
        ),
      };
    },
  });
}

export function visibilityDraftTool(root: string, actor: string) {
  return createTool({
    id: "ai_visibility_save_draft",
    description:
      "Save the actual new or revised copy for an observed content gap, with its target page, verified product facts and retest. One draft per tracked prompt configuration; reuse an existing draft and edit it in its Project Table. This writes only to the Project.",
    inputSchema: z.object({
      ...scope,
      window_days: gapWindow,
      prompt_id: bindingSchema.shape.revision,
      target_page: z.string().trim().min(1),
      action: z.enum(["create", "update"]),
      draft: z.string().trim().min(1),
      source_facts: z
        .string()
        .trim()
        .min(1)
        .describe("Verified first-party facts and their source URLs or Project Pages."),
      retest: z.string().trim().min(1),
    }),
    execute: async (args, context) => {
      const { namespace: ns } = await projectStatus(context, actor, args);
      const project = args.project_id,
        table = ns + "-content",
        id = digest([ns, args.revision, args.prompt_id, "draft"]);
      const tables = getProjectTablesStore(root);
      if (await tables.getRowIn(project, table, id)) return { table, row_id: id, created: false };
      const gaps = await contentOpportunities(root, project, ns, args.revision, args.window_days);
      const gap = gaps.find((row) => row.prompt_id === args.prompt_id);
      if (!gap) throw new Error("No reviewed evidence of a content gap for this prompt and window.");
      const locale = context?.requestContext?.get("locale");
      await tables.createTableIn(project, {
        id: table,
        title: titles[locale === "ja" || locale === "zh-CN" ? locale : "en"][3],
        fields: fields(draftFields),
        actor,
        actorKind: "agent",
      });
      const created = await insertOnce(
        root,
        project,
        table,
        id,
        {
          ...gap,
          revision: args.revision,
          window_days: args.window_days,
          assessed_at: new Date().toISOString(),
          status: "draft",
          action: args.action,
          target_page: args.target_page,
          source_facts: args.source_facts,
          draft: args.draft,
          retest: args.retest,
        },
        actor,
      );
      return { table, row_id: id, created };
    },
  });
}

export function visibilityReviewTool(root: string, actor: string) {
  return createTool({
    id: "ai_visibility_review",
    description:
      "Save an evidence-backed review of an answer in Run history. Rank distinct brands by first appearance. Supply a literal quote and explicit null when a mention cannot be ranked. Record shortlist order separately.",
    inputSchema: z.object({
      ...scope,
      run_id: z.string().regex(/^[a-f0-9]{24}$/),
      position: z.number().int().positive().nullable(),
      quote: z.string(),
      shortlist_position: z.number().int().positive().nullish(),
      mentioned: z.boolean().optional(),
      competitors: z
        .array(
          z.object({
            name: z.string(),
            mentioned: z.boolean().optional(),
            position: z.number().int().positive().nullable(),
            quote: z.string(),
            shortlist_position: z.number().int().positive().nullish(),
          }),
        )
        .optional()
        .describe(
          "Review each mentioned competitor against the same answer, even when our own brand is absent.",
        ),
    }),
    execute: async (args, context) => {
      const { namespace: ns } = await projectStatus(context, actor, args);
      const tables = getProjectTablesStore(root),
        table = ns + "-runs";
      const row = await tables.getRowIn(args.project_id, table, args.run_id);
      if (
        !row ||
        row.cells.revision !== args.revision ||
        !["answered", "needs_review"].includes(String(row.cells.status))
      )
        throw new Error("This attempt has no reviewable answer in the selected plan.");
      const c = row.cells;
      const scored = await projectScore({
        row: { task_id: c.task_id, answer: c.answer, citations: JSON.parse(String(c.citations)) },
        brand: {
          name: c.brand,
          aliases: JSON.parse(String(c.aliases)),
          domains: JSON.parse(String(c.domains)),
        },
        competitors: JSON.parse(String(c.competitors ?? "[]")),
        review: args,
      });
      const { status, mentioned, domain_cited, position, shortlist_position, quote } = scored;
      await tables.updateRowIn(args.project_id, table, args.run_id, {
        actor,
        actorKind: "agent",
        cells: {
          status,
          mentioned,
          domain_cited,
          position,
          shortlist_position,
          quote,
          brand_scores: scored.brand_scores,
        },
      });
      return { run_id: args.run_id, status, mentioned, domain_cited, position };
    },
  });
}
