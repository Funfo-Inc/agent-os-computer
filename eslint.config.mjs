import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The Mastra runtime is a separate package with its own tsconfig +
    // build output; lint is gated by its own `npm run typecheck`.
    "apps/mastra-runtime/dist/**",
    "apps/mastra-runtime/.mastra/**",
    "apps/mastra-runtime/.package/**",
    "apps/mastra-runtime/node_modules/**",
    // Supabase Edge Functions run on Deno and are checked/deployed by the
    // Supabase CLI, not the Next.js/Node TypeScript pipeline.
    "supabase/functions/**",
  ]),
]);

export default eslintConfig;
