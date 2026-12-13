import "server-only";

import { getRuntimeTool } from "@/lib/api/runtime-tools";

import { buildSpecialistRecipe, type SpecialistRecipe } from "./recipe-builder";
import { OFFERED_SPECIALIST_TEMPLATES } from "./local-edition";

export type { SpecialistRecipe } from "./recipe-builder";

/**
 * Every specialist this edition offers as a recipe (see recipe-builder.ts),
 * CLI integrations resolved. In the Mac app that is the ones that work there
 * (`local-edition.ts`), so an Agent Manager does not offer one that cannot be
 * signed in.
 */
export function listSpecialistRecipes(): SpecialistRecipe[] {
  return OFFERED_SPECIALIST_TEMPLATES.map((template) =>
    buildSpecialistRecipe(template, (toolKey) => {
      const tool = getRuntimeTool(toolKey);
      if (!tool) return null;
      return {
        key: tool.key,
        label: tool.label,
        detectLabel: tool.install.kind === "script" ? tool.install.detectLabel : null,
      };
    }),
  );
}
