/**
 * Probe brave_web_search against the live Brave API.
 *
 *   cd apps/mastra-runtime
 *   npm run test:brave
 */
import { braveWebSearchTool } from "../src/tools/brave-search.js";

async function main(): Promise<void> {
  if (!process.env.BRAVE_SEARCH_API_KEY) {
    throw new Error("Set BRAVE_SEARCH_API_KEY");
  }

  const out = await braveWebSearchTool.execute({
    query: "OpenAI API pricing",
    count: 3,
  });
  console.log("query:", out.query);
  console.log("more_results_available:", out.more_results_available);
  for (const [index, row] of out.results.entries()) {
    console.log(`\n[${index}] ${row.title}`);
    console.log(`    ${row.url}`);
    console.log(`    ${row.description.slice(0, 160)}`);
  }
  if (out.results.length === 0) {
    process.exitCode = 1;
    console.error("No results returned.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
