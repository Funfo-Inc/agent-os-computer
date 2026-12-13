import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";

import { z } from "zod";

import type { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { readJson, isRecord } from "./common.js";

/**
 * Specialist recipes — each pre-built specialist's configuration as data
 * (tools, skills, connection lanes, MCP servers, required integration),
 * served by the control plane (`/api/runtime/specialists/recipes`, built from
 * the specialist catalog). They are the reference for configuring an agent:
 * `self_capabilities` shows them, `self_update` can apply one to the calling
 * agent, and `tool_catalog_list` hands them to an Agent Manager creating one.
 *
 * Best-effort everywhere: an older control plane without the route, or one
 * that is briefly unreachable, leaves the recipes out with a note — it never
 * fails the tool that wanted them.
 */

export const specialistRecipeSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The specialist's other-language names ("受付 Rosa"), so a Japanese or Chinese search finds it. */
  aliases: z.array(z.string()).optional(),
  category: z.string(),
  summary: z.string(),
  tools: z.array(z.string()),
  skills: z.array(z.string()),
  lanes: z.array(z.object({ lane: z.string(), scope: z.union([z.string(), z.array(z.string())]).optional() })),
  mcp: z.array(z.string()),
  integration: z
    .object({
      key: z.string(),
      label: z.string(),
      binary: z.string().nullable(),
      /** Set by the runtime: is the integration's binary on this agent computer? Null = can't tell. */
      installed: z.boolean().nullable().optional(),
    })
    .nullable(),
  secrets: z.array(z.object({ key: z.string(), optional: z.boolean() })),
  coming_soon: z.boolean().optional(),
});

export type SpecialistRecipe = z.infer<typeof specialistRecipeSchema>;

const CACHE_TTL_MS = 10 * 60_000;
let cache: { at: number; recipes: SpecialistRecipe[] } | null = null;

/** Is `binary` on this agent computer: the integrations' own bin dir first, then PATH. */
async function binaryInstalled(root: string, binary: string): Promise<boolean> {
  const dirs = [join(root, "bin"), ...(process.env.PATH ?? "").split(delimiter).filter(Boolean)];
  for (const dir of dirs) {
    try {
      await access(join(dir, binary), constants.X_OK);
      return true;
    } catch {
      // not here
    }
  }
  return false;
}

export async function loadSpecialistRecipes(
  env: ReturnType<typeof loadEnv>,
): Promise<{ recipes: SpecialistRecipe[]; error: string | null }> {
  let recipes = cache && Date.now() - cache.at < CACHE_TTL_MS ? cache.recipes : null;
  if (!recipes) {
    if (!env.agentOsApiUrl) return { recipes: [], error: "the platform API is not configured on this agent computer" };
    try {
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/specialists/recipes`,
        env.gatewaySecret,
        { tenantId: env.tenantId },
        { timeoutMs: 10_000 },
      );
      const json = await readJson(response);
      if (!response.ok || !isRecord(json) || !Array.isArray(json.recipes)) {
        return { recipes: [], error: `the platform answered HTTP ${response.status}` };
      }
      recipes = json.recipes.flatMap((raw) => {
        const parsed = specialistRecipeSchema.safeParse(raw);
        return parsed.success ? [parsed.data] : [];
      });
      cache = { at: Date.now(), recipes };
    } catch (err) {
      return { recipes: [], error: err instanceof Error ? err.message : String(err) };
    }
  }
  // Install state is read fresh: an integration installed a minute ago counts.
  const annotated = await Promise.all(
    recipes.map(async (recipe) =>
      recipe.integration
        ? {
            ...recipe,
            integration: {
              ...recipe.integration,
              installed: recipe.integration.binary
                ? await binaryInstalled(env.root, recipe.integration.binary)
                : null,
            },
          }
        : recipe,
    ),
  );
  return { recipes: annotated, error: null };
}

/**
 * Recipes matching a free-text need ("gmail", "slack", "github issues"):
 * every word must hit the recipe's id, name, category, summary, lanes, tools
 * or skills. Exported for tests.
 */
export function filterSpecialistRecipes(
  recipes: readonly SpecialistRecipe[],
  query: string | undefined,
): SpecialistRecipe[] {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...recipes];
  return recipes.filter((recipe) => {
    const haystack = [
      recipe.id,
      recipe.name,
      ...(recipe.aliases ?? []),
      recipe.category,
      recipe.summary,
      ...recipe.lanes.map((lane) => lane.lane),
      ...recipe.tools,
      ...recipe.skills,
      recipe.integration?.label ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** Test seam: drop the cached recipe list. */
export function resetSpecialistRecipeCache(): void {
  cache = null;
}
