import { createTool } from "@mastra/core/tools";
import Exa, {
  ExaError,
  type AgentRun,
  type ContentsOptions,
  type RegularSearchOptions,
} from "exa-js";
import { z } from "zod";

import { SharedKeyNotApprovedError, sharedKeyUsable } from "../shared-key-policy.js";
import { isRecord } from "./common.js";

// Exa web-research tools: search (find pages), get_contents (read them), and
// agent_run (delegate a bounded sub-investigation to Exa's own agent).
//
// All three go through the official `exa-js` client rather than hand-rolled
// fetches, so we track the current API surface instead of a snapshot of it —
// the reason `exa_agent_run` exists at all is that `/answer`, which this
// replaces, is the superseded generation: an answer endpoint with no run
// lifecycle, no structured output and no per-field grounding.

export const EXA_WEB_SEARCH_TOOL_ID = "exa_web_search";
export const EXA_GET_CONTENTS_TOOL_ID = "exa_get_contents";
export const EXA_AGENT_RUN_TOOL_ID = "exa_agent_run";

// Exa 3.0 (2026-10-19) sizes each page's highlights by how relevant the page
// is to the query, and recommends them over page text as model context. So
// search asks for highlights alone and leaves their length to Exa — a fixed
// `maxCharacters` would opt out of that. Measured live: about the same size
// as the old 2000-char excerpt + 500-char highlight, but all of it relevant
// passages rather than each page's opening.
// Agents that need the full body call exa_get_contents on the URL.
//
// Exa caps a search's `objective` at 4096 characters; longer is cut rather
// than failing the search.
const SEARCH_OBJECTIVE_MAX_CHARACTERS = 4096;
// exa_get_contents is the deliberate "read this page properly" step, so it
// returns page text — still bounded, because a research turn reads several
// pages and the whole point is to keep the context affordable.
const CONTENTS_TEXT_MAX_CHARACTERS = 6000;
const CONTENTS_TEXT_HARD_CAP = 20_000;
const CONTENTS_MAX_URLS = 10;

// An agent run is a multi-step investigation on Exa's side, so it is polled,
// not awaited in one request. The wait is bounded here: a tool call that blocks
// for many minutes stalls the whole chat turn, and a run that outlives the wait
// is NOT lost — the tool hands back its id to poll again.
const AGENT_RUN_DEFAULT_WAIT_SECONDS = 120;
const AGENT_RUN_MAX_WAIT_SECONDS = 240;
const AGENT_RUN_POLL_INTERVAL_MS = 2000;

/**
 * The Exa key an agent uses, in priority order:
 *
 *  1. `EXA_API_KEY__<SLUG>` — the key connected to THIS agent (the "Exa" card
 *     on its page). Research is metered per search, so a workspace hands a
 *     heavy researcher its own key/quota instead of billing everyone's
 *     lookups to one account.
 *  2. `EXA_API_KEY` — the workspace-wide key from Settings → Secrets.
 *
 * Same suffix convention as the per-agent Lark/LINE/Slack credentials
 * (see `agentScopedSecretKey` in secrets.ts — kept in sync with the control
 * plane's `agentScopedRuntimeSecretKey`).
 */
export function exaAgentApiKeyName(agentSlug: string): string {
  return `EXA_API_KEY__${agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

/**
 * The key to use, or null when neither is set. Pure over the env so the
 * priority rule is testable without a live agent run.
 */
export function pickExaApiKey(
  env: Record<string, string | undefined>,
  agentSlug: string | null,
  sharedAllowed = true,
): string | null {
  const perAgent = agentSlug ? env[exaAgentApiKeyName(agentSlug)]?.trim() : undefined;
  if (perAgent) return perAgent;
  return sharedAllowed ? env.EXA_API_KEY?.trim() || null : null;
}

/** An Exa client on the calling agent's key. Throws when it has none to use. */
function exaClient(context: unknown, toolId: string): Exa {
  const slug = callingAgentSlug(context);
  const sharedAllowed = sharedKeyUsable("exa", slug);
  const apiKey = pickExaApiKey(process.env, slug, sharedAllowed);
  if (!apiKey) {
    if (!sharedAllowed && process.env.EXA_API_KEY?.trim()) throw new SharedKeyNotApprovedError("exa");
    throw new Error(
      `${toolId} needs an Exa API key. Either connect a key for this agent alone (the "Exa" card on the agent's page) or set the agent computer-wide EXA_API_KEY in Settings → Secrets.`,
    );
  }
  // The SDK logs the API's request `warnings` (a deprecated or ignored field)
  // to the runtime log once each. They are for us to fix, not for the model.
  return new Exa(apiKey);
}

/** The agent whose turn is calling — null when the caller isn't an agent run. */
function callingAgentSlug(context: unknown): string | null {
  const slug = (context as { agent?: { agentId?: unknown } } | undefined)?.agent
    ?.agentId;
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

export const EXA_WEB_SEARCH_SYSTEM_PROMPT = [
  "Web research workflow:",
  "1. Call `exa_web_search` with a focused query, plus an `objective` saying what the search is for — which pages should rank first and what to pull from them. Results carry the passages most relevant to it inline (highlights), so most lookups need no second fetch.",
  "2. To read a specific page properly (long docs, complete pricing tables), call `exa_get_contents` with its URL — ask for a `summary_query` when you want the page answered against a question rather than dumped, and set `max_age_hours: 0` for a page that changes daily. `gemini_url_context` is an alternative reader when it is attached.",
  "3. `exa_agent_run` delegates one BOUNDED sub-investigation to Exa's own research agent — best for a list you need built or enriched (\"companies matching X, with their funding stage\") or a fact that needs several sources reconciled. Pass an `output_schema` when you want rows back instead of prose. Never hand it the whole research question: the analysis and the report are yours, and its output is a source to check like any other.",
  "4. Start wide, then narrow, and scale the effort to the question: a short general query first to map the landscape, then specific queries for the gaps — 1–2 searches for a lookup, 3–5 for a comparison, more for an open-ended report, stopping as soon as the sources agree and you can answer confidently. Long, over-specified first queries return nothing and cost a round trip.",
  "5. Every claim that came from the web carries its source URL. Say plainly when sources disagree or when you could not verify something — never fill the gap with a guess, and never invent a URL, a title or a quotation.",
  "6. Use sandbox curl/wget only when you need raw HTML bytes; it requires per-host egress allowlisting. Never curl Agent OS Drive attachment download URLs — read staged files via workspace paths from the attachment manifest.",
].join("\n");

// No `type` choice: Exa 3.0 recommends `auto`, dropped `neural`/`keyword`
// from its docs, and its cheaper `lite` rejects every filter and content
// option this tool sends. An old call that still passes `type` has it
// stripped by the schema, not rejected.
const exaWebSearchInput = z.object({
  query: z
    .string()
    .min(1)
    .describe("Search query. Describe the ideal page in natural language rather than listing keywords."),
  // `.nullish()`: codex-lane models send explicit null for "omitted" (see
  // exa_agent_run's schema).
  objective: z
    .string()
    .nullish()
    .describe(
      "What this search is for, beyond the query: which pages should rank first, which to leave out, and which facts or figures to pull from them. Exa ranks results and picks each page's highlights against it.",
    ),
  num_results: z
    .number()
    .int()
    .min(1)
    .max(25)
    .optional()
    .describe("Maximum results to return (default 10, max 25)."),
  category: z
    .enum([
      "company",
      "publication",
      "news",
      "personal site",
      "financial report",
      "people",
    ])
    .optional()
    .describe(
      "Restrict results to one curated category (e.g. 'publication' for papers, 'news' for reporting, 'financial report' for filings). Omit for the whole web. 'company' and 'people' reject the published-date filters, and 'people' rejects exclude_domains.",
    ),
  include_domains: z
    .array(z.string())
    .optional()
    .describe("Restrict results to these domains (e.g. ['arxiv.org', 'docs.exa.ai'])."),
  exclude_domains: z
    .array(z.string())
    .optional()
    .describe("Exclude results from these domains."),
  start_published_date: z
    .string()
    .optional()
    .describe(
      "Only results published on/after this ISO date (e.g. '2026-01-01'). Use it when recency matters — it is the difference between current and stale answers.",
    ),
  end_published_date: z
    .string()
    .optional()
    .describe("Only results published on/before this ISO date (e.g. '2026-06-30')."),
});

/** The `exa.search` options for one tool call. Pure, so the request shape is testable. */
export function exaSearchOptions(
  input: z.infer<typeof exaWebSearchInput>,
): RegularSearchOptions & { contents: ContentsOptions } {
  const objective = input.objective?.trim().slice(0, SEARCH_OBJECTIVE_MAX_CHARACTERS);
  return {
    type: "auto",
    numResults: input.num_results ?? 10,
    ...(objective ? { objective } : {}),
    ...(input.category ? { category: input.category } : {}),
    ...(input.include_domains?.length ? { includeDomains: input.include_domains } : {}),
    ...(input.exclude_domains?.length ? { excludeDomains: input.exclude_domains } : {}),
    ...(input.start_published_date ? { startPublishedDate: input.start_published_date } : {}),
    ...(input.end_published_date ? { endPublishedDate: input.end_published_date } : {}),
    contents: { highlights: true },
  };
}

export const exaWebSearchTool = createTool({
  id: EXA_WEB_SEARCH_TOOL_ID,
  description:
    "Search the web via the Exa Search API. Returns ranked results with title, URL, and the passages most relevant to your query and objective (highlights) in a single call. For the full body of a specific page, use exa_get_contents on its URL.",
  inputSchema: exaWebSearchInput,
  outputSchema: z.object({
    query: z.string(),
    results: z.array(
      z.object({
        title: z.string(),
        url: z.string().url(),
        highlights: z.array(z.string()).optional(),
        text: z.string().optional(),
        published_date: z.string().optional(),
        author: z.string().optional(),
      }),
    ),
    /** Exa's notes on how the results were produced, e.g. a `site:` restriction it had to relax. */
    notices: z.array(z.string()).optional(),
  }),
  execute: async (input, context) => {
    const exa = exaClient(context, EXA_WEB_SEARCH_TOOL_ID);
    const query = input.query.trim();

    const response = await withExaErrors(EXA_WEB_SEARCH_TOOL_ID, () =>
      exa.search(query, exaSearchOptions(input)),
    );
    const notices = parseExaNotices(response.notices);

    return {
      query,
      results: parseExaResults(response.results),
      ...(notices.length > 0 ? { notices } : {}),
    };
  },
});

const exaGetContentsInput = z.object({
  urls: z
    .array(z.string().url())
    .min(1)
    .max(CONTENTS_MAX_URLS)
    .describe(
      `Page URLs to read (max ${CONTENTS_MAX_URLS} per call). Pass the URLs exactly as the search returned them.`,
    ),
  summary_query: z
    .string()
    .optional()
    .describe(
      "Ask each page a question and get a short answer from it (e.g. 'What pricing tiers and limits does this page state?'). The cheapest way to read many pages at once.",
    ),
  highlights_query: z
    .string()
    .optional()
    .describe("Return the passages most relevant to this question, verbatim, for quoting."),
  text_max_characters: z
    .number()
    .int()
    .min(200)
    .max(CONTENTS_TEXT_HARD_CAP)
    .optional()
    .describe(
      `Cap on full-text characters per page (default ${CONTENTS_TEXT_MAX_CHARACTERS}, max ${CONTENTS_TEXT_HARD_CAP}). To skip the body entirely, set include_text false and ask a summary_query instead.`,
    ),
  include_text: z
    .boolean()
    .optional()
    .describe(
      "Include the page body (default true). Set false with summary_query/highlights_query for a token-cheap pass over many pages.",
    ),
  // Replaces `livecrawl`, which Exa deprecated: it never guaranteed a fresh
  // fetch. `.nullish()` for the same codex null footgun as `objective`.
  max_age_hours: z
    .number()
    .int()
    .min(-1)
    .max(720)
    .nullish()
    .describe(
      "Freshness: fetch the page live when Exa's cached copy is older than this many hours. 0 always fetches live — use it for pages that change daily; a live fetch is slower. -1 uses the cache only. Omit (default) to use the cached copy and fetch live only pages Exa has none of.",
    ),
});

/** The `exa.getContents` options for one tool call. Pure, so the request shape is testable. */
export function exaContentsOptions(input: z.infer<typeof exaGetContentsInput>): ContentsOptions {
  // Nothing asked for at all would return bare metadata, so the body is the
  // default rather than a silent empty read.
  const includeText =
    input.include_text !== false || (!input.summary_query && !input.highlights_query);
  return {
    ...(input.max_age_hours != null ? { maxAgeHours: input.max_age_hours } : {}),
    ...(includeText
      ? { text: { maxCharacters: input.text_max_characters ?? CONTENTS_TEXT_MAX_CHARACTERS } }
      : {}),
    ...(input.summary_query ? { summary: { query: input.summary_query } } : {}),
    // No `maxCharacters`: Exa sizes the passages to their relevance.
    ...(input.highlights_query ? { highlights: { query: input.highlights_query } } : {}),
  };
}

export const exaGetContentsTool = createTool({
  id: EXA_GET_CONTENTS_TOOL_ID,
  description:
    "Read specific web pages through Exa: full text, query-relevant highlights, and an optional per-page summary answered against your question. Use it on URLs a search already surfaced, not to discover pages.",
  inputSchema: exaGetContentsInput,
  outputSchema: z.object({
    results: z.array(
      z.object({
        url: z.string(),
        title: z.string(),
        text: z.string().optional(),
        summary: z.string().optional(),
        highlights: z.array(z.string()).optional(),
        published_date: z.string().optional(),
        author: z.string().optional(),
      }),
    ),
    /** URLs Exa could not read, with its reason — so the agent can say so instead of inventing content. */
    unavailable: z.array(z.object({ url: z.string(), reason: z.string() })).optional(),
  }),
  execute: async (input, context) => {
    const exa = exaClient(context, EXA_GET_CONTENTS_TOOL_ID);

    const response = await withExaErrors(EXA_GET_CONTENTS_TOOL_ID, () =>
      exa.getContents(input.urls, exaContentsOptions(input)),
    );

    const results = parseExaResults(response.results);
    const unavailable = parseExaUnavailable(response.statuses, input.urls, results);

    return {
      results,
      ...(unavailable.length > 0 ? { unavailable } : {}),
    };
  },
});

export const exaAgentRunTool = createTool({
  id: EXA_AGENT_RUN_TOOL_ID,
  description:
    "Delegate ONE bounded sub-investigation to Exa's own research agent (the Agent runs API): it searches and reads across many sources for several steps, then returns text plus — when you pass an output_schema — structured rows, each field grounded in the URLs it came from. Best for building or enriching a list, or reconciling a fact across sources. It does not replace your own analysis or your report. Runs take a while: this waits, and hands back a run_id to poll again if the wait runs out.",
  // Every optional field is also .nullable(): codex-lane models emit explicit
  // null for "omitted" (same footgun as agent_update's profileHtml, #315), and
  // a null output_schema must mean "prose" — not a silently dropped schema.
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .nullish()
      .describe(
        "The task, in plain language, scoped to one question (e.g. 'Find AI infrastructure companies that are hiring founding designers, with the role's location'). Omit only when resuming with run_id.",
      ),
    output_schema: z
      .record(z.string(), z.unknown())
      .nullish()
      .describe(
        "JSON Schema for structured output, e.g. {\"type\":\"object\",\"properties\":{\"companies\":{\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"name\":{\"type\":\"string\"},\"role_url\":{\"type\":\"string\"}}}}}}. Keep it flat and small. Omit for prose.",
      ),
    system_prompt: z
      .string()
      .nullish()
      .describe(
        "Extra standing guidance for the run: sources to prefer or avoid, how recent results must be, what language to answer in, what to leave out.",
      ),
    effort: z
      .enum(["low", "medium", "high"])
      .nullish()
      .describe(
        "How hard Exa works the task. Higher means more searches, more reading, more time and more cost — raise it only for a genuinely hard sub-question. Omit for Exa's default.",
      ),
    run_id: z
      .string()
      .nullish()
      .describe(
        "Resume waiting on a run this tool already started (use the run_id it returned when the wait ran out). Pass this INSTEAD of query — it never starts new work or spends again.",
      ),
    wait_seconds: z
      .number()
      .int()
      .min(15)
      .max(AGENT_RUN_MAX_WAIT_SECONDS)
      .nullish()
      .describe(
        `How long to wait for the run before handing back its id to poll again (default ${AGENT_RUN_DEFAULT_WAIT_SECONDS}, max ${AGENT_RUN_MAX_WAIT_SECONDS}). Use 15 to fan out: start several runs, collect each by run_id.`,
      ),
  }),
  outputSchema: z.object({
    run_id: z.string(),
    status: z.string(),
    /** Why Exa stopped: schema_satisfied, budget_reached, … */
    stop_reason: z.string().optional(),
    /** The run's prose output. Empty when it answered purely in `structured`. */
    text: z.string(),
    /** Parsed object matching `output_schema`, when one was given. */
    structured: z.unknown().optional(),
    /**
     * Per-field grounding: which URLs support which part of the output, and how
     * confident Exa is. This is what makes the run citable — an ungrounded
     * field is a claim to verify, not a finding.
     */
    grounding: z
      .array(
        z.object({
          field: z.string(),
          confidence: z.string().optional(),
          citations: z.array(z.object({ url: z.string(), title: z.string().optional() })),
        }),
      )
      .optional(),
    /** What the run spent, so the agent can report and moderate its own cost. */
    usage: z
      .object({
        searches: z.number().optional(),
        cost_dollars: z.number().optional(),
      })
      .optional(),
  }),
  execute: async (input, context) => {
    const exa = exaClient(context, EXA_AGENT_RUN_TOOL_ID);
    const waitMs = (input.wait_seconds ?? AGENT_RUN_DEFAULT_WAIT_SECONDS) * 1000;
    const query = input.query?.trim();

    if (!query && !input.run_id) {
      throw new Error(
        `${EXA_AGENT_RUN_TOOL_ID} needs either a query (to start a run) or a run_id (to resume one).`,
      );
    }

    const runId =
      input.run_id?.trim() ||
      (
        await withExaErrors(EXA_AGENT_RUN_TOOL_ID, () =>
          exa.agent.runs.create({
            query: query as string,
            ...(input.output_schema ? { outputSchema: input.output_schema } : {}),
            ...(input.system_prompt ? { systemPrompt: input.system_prompt } : {}),
            ...(input.effort ? { effort: input.effort } : {}),
          }),
        )
      ).id;

    let run: AgentRun;
    try {
      run = await exa.agent.runs.pollUntilFinished(runId, {
        timeoutMs: waitMs,
        pollInterval: AGENT_RUN_POLL_INTERVAL_MS,
      });
    } catch (error) {
      // A timeout is not a failure — the run is still going on Exa's side, and
      // it has already been paid for. Hand back the id so the next call
      // collects it instead of starting the work over.
      if (isExaTimeout(error)) {
        throw new Error(
          `The Exa agent run is still working after ${Math.round(waitMs / 1000)}s (run_id: ${runId}). Call ${EXA_AGENT_RUN_TOOL_ID} again with run_id "${runId}" to keep waiting — do not start a new run — and tell the user it is still running.`,
        );
      }
      throw asExaError(EXA_AGENT_RUN_TOOL_ID, error);
    }

    if (run.status === "failed") {
      throw new Error(
        `The Exa agent run failed (run_id: ${runId})${run.error?.message ? `: ${run.error.message}` : "."} Narrow the task or try again.`,
      );
    }
    if (run.status === "cancelled") {
      throw new Error(`The Exa agent run was cancelled (run_id: ${runId}).`);
    }

    const usage = {
      ...(typeof run.usage?.searches === "number" ? { searches: run.usage.searches } : {}),
      ...(typeof run.costDollars?.total === "number"
        ? { cost_dollars: run.costDollars.total }
        : {}),
    };
    const grounding = parseAgentGrounding(run);

    return {
      run_id: runId,
      status: run.status,
      ...(run.stopReason ? { stop_reason: run.stopReason } : {}),
      text: typeof run.output?.text === "string" ? run.output.text : "",
      ...(run.output?.structured !== undefined && run.output.structured !== null
        ? { structured: run.output.structured }
        : {}),
      ...(grounding.length > 0 ? { grounding } : {}),
      ...(Object.keys(usage).length > 0 ? { usage } : {}),
    };
  },
});

type ExaResult = {
  title: string;
  url: string;
  text?: string;
  summary?: string;
  highlights?: string[];
  published_date?: string;
  author?: string;
};

/**
 * Normalize `search`/`getContents` result rows onto the tools' output shape.
 * Defensive rather than trusting the declared types: which content fields come
 * back depends on what was requested, and a missing title must not become the
 * string "undefined" in an agent's citation.
 */
function parseExaResults(results: unknown): ExaResult[] {
  if (!Array.isArray(results)) return [];
  return results.flatMap((item) => {
    if (!isRecord(item)) return [];
    const { title, url, text, summary, highlights, publishedDate, author } = item;
    if (typeof url !== "string") return [];
    const result: ExaResult = {
      title: typeof title === "string" && title.trim() ? title : url,
      url,
    };
    // Only when asked for and non-empty: search asks for highlights alone, and
    // ten `text: ""` fields are tokens the model reads for nothing.
    if (typeof text === "string" && text.trim().length > 0) {
      result.text = text;
    }
    if (typeof summary === "string" && summary.trim().length > 0) {
      result.summary = summary;
    }
    const cleanHighlights = Array.isArray(highlights)
      ? highlights.filter((h): h is string => typeof h === "string" && h.trim().length > 0)
      : [];
    if (cleanHighlights.length > 0) result.highlights = cleanHighlights;
    if (typeof publishedDate === "string" && publishedDate.trim().length > 0) {
      result.published_date = publishedDate;
    }
    if (typeof author === "string" && author.trim().length > 0) {
      result.author = author;
    }
    return [result];
  });
}

/**
 * The messages of a search's `notices`: Exa's notes on how the results were
 * produced (e.g. a `site:` restriction relaxed because nothing matched it),
 * written to be shown to the model reading the results.
 */
export function parseExaNotices(notices: unknown): string[] {
  if (!Array.isArray(notices)) return [];
  return notices.flatMap((notice) =>
    isRecord(notice) && typeof notice.message === "string" && notice.message.trim()
      ? [notice.message]
      : [],
  );
}

/**
 * URLs the caller asked for that came back with no content. Exa reports
 * per-URL trouble in `statuses`; anything missing from both that list and the
 * results is reported as unavailable anyway, so a page that silently dropped
 * out can never read as "this page had nothing to say".
 */
function parseExaUnavailable(
  statuses: unknown,
  requested: readonly string[],
  results: readonly ExaResult[],
): Array<{ url: string; reason: string }> {
  const returned = new Set(results.map((result) => result.url));
  const reasons = new Map<string, string>();
  if (Array.isArray(statuses)) {
    for (const entry of statuses) {
      if (!isRecord(entry)) continue;
      const url = typeof entry.id === "string" ? entry.id : null;
      const status = typeof entry.status === "string" ? entry.status : null;
      if (!url || !status || status === "success") continue;
      const detail = isRecord(entry.error) && typeof entry.error.tag === "string"
        ? entry.error.tag
        : null;
      reasons.set(url, detail ? `${status} (${detail})` : status);
    }
  }
  return requested
    .filter((url) => !returned.has(url))
    .map((url) => ({ url, reason: reasons.get(url) ?? "no content returned" }));
}

/** Per-field citations from an agent run, flattened onto the output shape. */
function parseAgentGrounding(run: AgentRun): Array<{
  field: string;
  confidence?: string;
  citations: Array<{ url: string; title?: string }>;
}> {
  const entries = run.output?.grounding;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.field !== "string") return [];
    const citations = Array.isArray(entry.citations)
      ? entry.citations.flatMap((citation) => {
          if (!isRecord(citation) || typeof citation.url !== "string") return [];
          return [
            {
              url: citation.url,
              ...(typeof citation.title === "string" && citation.title.trim()
                ? { title: citation.title }
                : {}),
            },
          ];
        })
      : [];
    return [
      {
        field: entry.field,
        ...(typeof entry.confidence === "string" ? { confidence: entry.confidence } : {}),
        citations,
      },
    ];
  });
}

/** Run an Exa call, mapping its errors to something an agent can act on. */
async function withExaErrors<T>(toolId: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw asExaError(toolId, error);
  }
}

function asExaError(toolId: string, error: unknown): Error {
  if (error instanceof ExaError) {
    if (error.statusCode === 401) {
      return new Error(
        `${toolId}: Exa rejected the API key (${error.message}). Check the Exa key connected to this agent, or the agent computer-wide EXA_API_KEY.`,
      );
    }
    // 403 is not always the key: an egress proxy in front of api.exa.ai answers
    // the same way. Report the status and pass the body through rather than
    // asserting a cause the message may contradict.
    if (error.statusCode === 403) {
      return new Error(
        `${toolId}: Exa returned 403 forbidden (${error.message}). Usually the API key lacks access to this endpoint — check the key connected to this agent, or the agent computer-wide EXA_API_KEY.`,
      );
    }
    if (error.statusCode === 429) {
      return new Error(
        `${toolId}: Exa rate limit or quota exceeded (${error.message}). The key in use is out of budget — wait, or connect a key for this agent alone.`,
      );
    }
    return new Error(`${toolId}: Exa request failed (HTTP ${error.statusCode}): ${error.message}`);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** The SDK signals a poll timeout with a plain Error naming the run. */
function isExaTimeout(error: unknown): boolean {
  return error instanceof Error && /polling timeout/i.test(error.message);
}
