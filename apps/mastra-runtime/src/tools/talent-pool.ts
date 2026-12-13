import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { loadSpecialistRecipes, type SpecialistRecipe } from "./specialist-recipes.js";

/**
 * Talent scouting — an Agent Manager asked to find someone for a job looks in
 * the Talent pool (the ready-made specialists, `src/lib/specialists/templates.ts`)
 * as well as the team, and offers the specialist that fits instead of
 * hand-building a lookalike that misses its setup and its updates.
 *
 * Two halves: `agent_list` ranks the Talent pool against its `query`
 * (`scoutTalentPool`) and returns the matches as `talent_pool` beside the
 * team's agents, and `talent_offer` shows one specialist as a card in the web
 * chat, which adds it to the viewer's own team in one click (or opens its
 * chat when they already have it). The pool is the control plane's recipe
 * list (specialist-recipes.ts), so a new specialist is scoutable the moment
 * the control plane ships it.
 */

export const TALENT_OFFER_TOOL_ID = "talent_offer";

// ---------------------------------------------------------------------------
// Word matching — shared with agent_list's team search
// ---------------------------------------------------------------------------

/**
 * Words that say nothing about the job. Models searching for "someone" pad
 * the query with them, and each one would match half the roster.
 */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "and", "or", "the", "of", "for", "to", "in", "on", "at", "by", "with", "who", "that", "this",
  "can", "could", "be", "do", "our", "my", "we", "us", "you", "your", "me", "any", "some", "someone",
  "somebody", "anyone", "find", "need", "want", "help", "helper", "agent", "agents", "assistant", "bot", "ai",
]);

/**
 * The searchable words of a free-text query, lowercased and deduplicated:
 * split on whitespace and punctuation (Latin and CJK), dropping one-letter
 * words and STOP_WORDS. `lark_cli` stays one word. Exported for tests.
 */
export function queryWords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[\s,.;:!?/|()[\]{}"'`、。，；：！？・「」『』（）【】]+/u)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word));
  return [...new Set(words)];
}

const ASCII_WORD = /^[a-z0-9 ]+$/;

function normalize(text: string): string {
  return text.toLowerCase().replace(/[_\-./]+/g, " ");
}

/**
 * Does `word` occur in `text`? Latin words match at the start of a word, so
 * "call" finds "calls" and "caller" but "ads" doesn't find "uploads"; ids
 * compare with `_`/`-` read as spaces ("google_ads" finds "ads"). Scripts
 * without word breaks (Japanese, Chinese) match anywhere. Exported for tests.
 */
export function textHasWord(text: string, word: string): boolean {
  const haystack = normalize(text);
  const needle = normalize(word).trim();
  if (!needle) return false;
  if (!ASCII_WORD.test(needle)) return haystack.includes(needle);
  for (let from = 0; ; ) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    if (at === 0 || !/[a-z0-9]/.test(haystack[at - 1]!)) return true;
    from = at + 1;
  }
}

const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]{2,}/gu;

function cjkRuns(text: string): string[] {
  return text.match(CJK_RUN) ?? [];
}

/** A searchable field: its name (reported back as `matched_on`), text and weight. */
export type ScoredField = { name: string; text: string | readonly string[] | null | undefined; weight: number };

/**
 * Score a candidate against query words: each word adds the weight of the
 * heaviest field it appears in. Japanese and Chinese queries often arrive as
 * one unbroken sentence ("受付をしてくれる人"), which no field contains —
 * so a CJK run inside a NAME field (weight ≥ 3) that the raw query contains
 * counts too. Returns the score and the fields that matched. Exported for
 * tests.
 */
export function scoreFields(
  fields: readonly ScoredField[],
  words: readonly string[],
  rawQuery: string,
): { score: number; matched: string[] } {
  const texts = fields.map((field) => ({
    ...field,
    values: (Array.isArray(field.text) ? field.text : [field.text]).filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    ),
  }));
  const matched = new Set<string>();
  let score = 0;
  for (const word of words) {
    let best: (typeof texts)[number] | null = null;
    for (const field of texts) {
      if (!field.values.some((value) => textHasWord(value, word))) continue;
      matched.add(field.name);
      if (!best || field.weight > best.weight) best = field;
    }
    if (best) score += best.weight;
  }
  const raw = rawQuery.toLowerCase();
  for (const field of texts) {
    if (field.weight < 3) continue;
    for (const value of field.values) {
      for (const run of cjkRuns(value)) {
        if (words.includes(run) || !raw.includes(run)) continue;
        matched.add(field.name);
        score += field.weight;
      }
    }
  }
  // Field order, not hit order, so `matched_on` reads the same every time.
  return { score, matched: fields.flatMap((field) => (matched.has(field.name) ? [field.name] : [])) };
}

/**
 * The least score a multi-word query must reach: one weak hit (a word in an
 * agent's instructions, a specialist's tool ids) is noise when the query
 * named several things.
 */
export function minimumScore(words: readonly string[]): number {
  return words.length >= 2 ? 2 : 1;
}

// ---------------------------------------------------------------------------
// The Talent pool
// ---------------------------------------------------------------------------

export const talentPoolMatchSchema = z.object({
  id: z.string().describe("Talent pool id — what talent_offer takes."),
  name: z.string(),
  category: z.string(),
  summary: z.string(),
  on_your_team: z
    .string()
    .optional()
    .describe(
      "Present when the calling user already has this specialist: the slug of their own copy. Send them to its chat instead of offering it again.",
    ),
});

export type TalentPoolMatch = z.infer<typeof talentPoolMatchSchema>;

/** Specialists offered per search — enough to compare, few enough to read. */
export const TALENT_POOL_LIMIT = 3;

/**
 * The slug of the caller's own copy of a specialist, if any: added
 * specialists are `<id>` (workspace-scoped, legacy) or `<id>-<8-hex user
 * hash>` (`specialistUserSlug` in src/lib/specialists/provision.ts) — exact,
 * so a hand-built `github-reviewer` is not the GitHub specialist.
 */
export function ownInstanceSlug(recipeId: string, ownedSlugs: readonly string[]): string | null {
  const id = recipeId.toLowerCase();
  return ownedSlugs.find((slug) => slug === id || new RegExp(`^${escapeRegExp(id)}-[0-9a-f]{8}$`).test(slug)) ?? null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Rank the Talent pool against a query: best first, at most `limit`, below
 * `minimumScore` dropped. Names (including the Japanese and Chinese ones in
 * `aliases`) weigh most, then the category and summary, then the tool,
 * skill and connection ids. Specialists still marked coming soon can't be
 * added, so they never surface. Exported for tests.
 */
export function scoutTalentPool(
  recipes: readonly SpecialistRecipe[],
  query: string,
  options: { ownedSlugs?: readonly string[]; limit?: number } = {},
): TalentPoolMatch[] {
  const words = queryWords(query);
  if (words.length === 0 && cjkRuns(query).length === 0) return [];
  const floor = minimumScore(words);
  const ranked = recipes.flatMap((recipe, index) => {
    if (recipe.coming_soon) return [];
    const { score } = scoreFields(
      [
        { name: "id", text: recipe.id, weight: 3 },
        { name: "name", text: [recipe.name, ...(recipe.aliases ?? [])], weight: 3 },
        { name: "category", text: recipe.category, weight: 2 },
        { name: "summary", text: recipe.summary, weight: 2 },
        {
          name: "setup",
          text: [
            ...recipe.lanes.map((lane) => lane.lane),
            ...recipe.tools,
            ...recipe.skills,
            ...recipe.mcp,
            recipe.integration?.label ?? "",
          ],
          weight: 1,
        },
      ],
      words,
      query,
    );
    return score >= floor ? [{ recipe, score, index }] : [];
  });
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.slice(0, options.limit ?? TALENT_POOL_LIMIT).map(({ recipe }) => {
    const own = ownInstanceSlug(recipe.id, options.ownedSlugs ?? []);
    return {
      id: recipe.id,
      name: recipe.name,
      category: recipe.category,
      summary: recipe.summary,
      ...(own ? { on_your_team: own } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// talent_offer
// ---------------------------------------------------------------------------

/**
 * Web-chat guidance for an agent that builds agents: look on the team, then
 * in the Talent pool, and build only when neither has the job covered.
 * Rides the same per-turn web gate as `talent_offer` itself (agents.ts).
 */
export const TALENT_SCOUTING_SYSTEM_PROMPT = `When someone asks whether you know someone who could do a job, wants an agent for one, or asks you to build one, look in this order. (1) The team: call \`agent_list\` with a short \`query\` — the job in a word or two ("receptionist", "invoices"), not a list of synonyms. (2) The Talent pool: the same result carries \`talent_pool\`, the ready-made specialists that match. Each arrives configured for that one job — its tools, skills, connections and setup — and keeps receiving updates. When one fits, call \`${TALENT_OFFER_TOOL_ID}\` with its id: a card in this chat lets the person add it to their team in one click, or opens its chat if \`on_your_team\` says they already have it. Offer it rather than building a lookalike, which misses the specialist's setup and its updates. (3) Only when neither fits, or they turn the specialist down, offer to build a new agent. Say which you found — a teammate by name, a specialist from the Talent pool, or neither — before proposing anything.`;

export const talentOfferTool = createTool({
  id: TALENT_OFFER_TOOL_ID,
  description:
    "Offer a ready-made specialist from the Talent pool as a card in this chat: its picture, name and job, with a one-click \"Add to team\" (or \"Chat\" when the person already has it). Use when `agent_list`'s `talent_pool` has a specialist that does the job someone asked about — instead of building a lookalike agent. Pass the specialist's Talent pool `id`. Several cards in one turn are fine when two specialists fit; then say in a line why each fits.",
  inputSchema: z.object({
    specialist: z
      .string()
      .min(1)
      .max(80)
      .describe("The specialist's Talent pool id, from agent_list's `talent_pool` (e.g. 'receptionist')."),
    reason: z
      .string()
      .max(300)
      .nullish()
      .describe("One short line shown on the card, in the person's language: why this specialist fits what they asked for."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    specialist: z.string().optional(),
    name: z.string().optional(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const rc =
      context && typeof context === "object" && "requestContext" in context
        ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
        : undefined;
    const sessionId = stringFrom(rc?.get?.("session_id") ?? rc?.get?.("sessionId"));
    const userId = stringFrom(rc?.get?.("user_id"));
    if (!sessionId || !userId) {
      return {
        ok: false,
        note: "No interactive chat here, so the card can't be shown. Name the specialist and tell them to add it from Talent → Talent pool.",
      };
    }

    const { recipes, error } = await loadSpecialistRecipes(loadEnv());
    if (error) {
      return {
        ok: false,
        note: `The Talent pool can't be read right now (${error}). Name the specialist and tell them to add it from Talent → Talent pool.`,
      };
    }
    return offerFromRecipes(recipes, input.specialist);
  },
});

/** The pure verdict behind talent_offer, once the pool is loaded. Exported for tests. */
export function offerFromRecipes(
  recipes: readonly SpecialistRecipe[],
  requested: string,
): { ok: boolean; specialist?: string; name?: string; note: string } {
  const wanted = requested.trim().toLowerCase();
  const recipe =
    recipes.find((entry) => entry.id.toLowerCase() === wanted) ??
    recipes.find((entry) => entry.name.toLowerCase() === wanted) ??
    null;
  if (!recipe) {
    // Soft refusal that names the valid ids, so the agent corrects itself in
    // the same run instead of dead-ending.
    const ids = recipes.filter((entry) => !entry.coming_soon).map((entry) => entry.id);
    return {
      ok: false,
      note: `No specialist '${requested}' in the Talent pool. Pass an id from agent_list's \`talent_pool\`; the pool's ids are: ${ids.join(", ")}.`,
    };
  }
  if (recipe.coming_soon) {
    return {
      ok: false,
      specialist: recipe.id,
      name: recipe.name,
      note: `${recipe.name} is coming soon and can't be added yet — say so instead of showing a card.`,
    };
  }
  return {
    ok: true,
    specialist: recipe.id,
    name: recipe.name,
    note: `A card for ${recipe.name} is showing in this chat: the person adds it to their own team from the card, or opens its chat if they already have it. Don't build a lookalike unless they turn it down. Finish with at most a line on why ${recipe.name} fits.`,
  };
}

function stringFrom(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
