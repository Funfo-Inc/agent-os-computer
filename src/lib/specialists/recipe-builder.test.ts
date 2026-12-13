import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { connectionLanesForTools } from "@/lib/connections/lanes";
import {
  DEFAULT_AGENT_BASE_TOOLS,
  DEFAULT_LEADER_ADMIN_TOOLS,
  WORKSPACE_OPS_TOOLS,
} from "@/lib/mastra/default-agents";

import { BROWSER_AGENT_TOOL_NAMES } from "./browser-copy";
import { buildSpecialistRecipe } from "./recipe-builder";
import { getSpecialistTemplate, HUB_SPECIALIST_TEMPLATES } from "./templates";

const integrations: Record<string, { key: string; label: string; detectLabel: string | null }> = {
  "gws-cli": { key: "gws-cli", label: "Google Workspace CLI", detectLabel: "gws" },
  gbp: { key: "gbp", label: "Google Business Profile", detectLabel: "Google Business Profile activation" },
};
const lookup = (key: string) => integrations[key] ?? null;

test("the Google Workspace recipe is the specialist's setup, as data", () => {
  const recipe = buildSpecialistRecipe(getSpecialistTemplate("gws")!, lookup);
  assert.equal(recipe.id, "gws");
  assert.ok(recipe.tools.includes("gws_pull_token"));
  assert.ok(recipe.skills.includes("gws-gmail"));
  assert.deepEqual(recipe.lanes, [{ lane: "gws" }]);
  assert.deepEqual(recipe.integration, { key: "gws-cli", label: "Google Workspace CLI", binary: "gws" });
});

test("recipes leave out the baseline every agent already carries", () => {
  for (const template of HUB_SPECIALIST_TEMPLATES) {
    const recipe = buildSpecialistRecipe(template, lookup);
    for (const baseline of DEFAULT_AGENT_BASE_TOOLS) {
      assert.ok(!recipe.tools.includes(baseline), `${recipe.id} still lists ${baseline}`);
    }
  }
});

test("recipes leave out the agent-administration tools, so a copy can't manage other agents", () => {
  const admin = new Set<string>([...DEFAULT_LEADER_ADMIN_TOOLS, ...WORKSPACE_OPS_TOOLS]);
  for (const template of HUB_SPECIALIST_TEMPLATES) {
    const recipe = buildSpecialistRecipe(template, lookup);
    for (const tool of recipe.tools) {
      assert.ok(!admin.has(tool), `${recipe.id} still lists ${tool}`);
    }
  }
});

test("the Lark recipe is the Lark job only: its sign-in tools and the lark lane", () => {
  const template = getSpecialistTemplate("lark")!;
  // The specialist itself still manages agents; only the recipe drops that.
  assert.ok(template.toolNames.includes("agent_update"));
  const recipe = buildSpecialistRecipe(template, lookup);
  assert.deepEqual(recipe.tools, ["lark_auth_setup", "lark_auth_confirm", "show_qr"]);
  assert.deepEqual(recipe.lanes, [{ lane: "lark" }]);
});

test("landing-page works with its own GitHub and Cloudflare identities and installs the Cloudflare CLI", () => {
  const template = getSpecialistTemplate("landing-page")!;
  const recipe = buildSpecialistRecipe(template, lookup);
  assert.deepEqual(template.provision, { kind: "cli", toolKey: "cloudflare-cli" });
  assert.deepEqual(recipe.tools, ["github_pull_token", "cloudflare_pull_auth", ...BROWSER_AGENT_TOOL_NAMES]);
  // The GitHub card starts on read & write, on the repositories picked on GitHub.
  assert.deepEqual(recipe.lanes, [{ lane: "github", scope: "write" }, { lane: "cloudflare" }]);
  // The Keychain token is only a fallback: each agent connects its own.
  assert.deepEqual(recipe.secrets, [{ key: "CLOUDFLARE_API_TOKEN", optional: true }]);
  assert.deepEqual(recipe.skills, ["landing-page", "github", "git-workspace", "cloudflare-cli"]);
  // `cloudflare-cli` is written by the CLI install, not shipped as a default skill.
  for (const id of recipe.skills.filter((skill) => skill !== "cloudflare-cli")) {
    assert.ok(existsSync(`apps/mastra-runtime/default-skills/${id}/SKILL.md`), `missing skill ${id}`);
  }
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    assert.match(template.setup?.kickoff[locale] ?? "", /Cloudflare Worker/);
    const copy = template.copy[locale];
    assert.match(copy.description, /Cloudflare Workers/);
    assert.match(copy.profileHtml ?? "", /Cloudflare Workers/);
    for (const term of [
      "Workers Static Assets",
      "Workers Builds",
      "Cloudflare Access",
      "Version Preview URL",
      "SHA",
      "cloudflare_pull_auth",
      "wrangler versions upload",
      "wrangler versions deploy <id>@100% --yes",
      "wrangler rollback",
      // The draft is watched in the Browser tab before any upload.
      "astro dev",
      "background: true",
      "browser_goto",
      "http://localhost:<port>",
      "browser_link",
      "kill_process",
    ]) {
      assert.ok(copy.instructions.includes(term), `${locale}: missing ${term}`);
    }
    assert.doesNotMatch(copy.instructions, /vercel|wrangler pages/i);
  }
});

test("Lea's starter config serves the Astro build without binding a live hostname", () => {
  const skill = readFileSync("apps/mastra-runtime/default-skills/landing-page/SKILL.md", "utf8");
  const example = skill.match(/```json\s+([\s\S]*?)```/);
  assert.ok(example, "missing Wrangler config example");
  const config = JSON.parse(example[1]);
  assert.equal(config.assets.directory, "./dist");
  assert.equal(config.routes, undefined);
  // A new Worker's first deploy has no public address of its own; only the
  // version preview link.
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, true);
  assert.equal(config.main, undefined);
  assert.equal(config.pages_build_output_dir, undefined);
});

test("a recipe names every sign-in its tools need", () => {
  for (const template of HUB_SPECIALIST_TEMPLATES) {
    const recipe = buildSpecialistRecipe(template, lookup);
    const declared = new Set(recipe.lanes.map((ref) => ref.lane));
    for (const lane of connectionLanesForTools(recipe.tools)) {
      // Website sign-ins have their own card (`browser_request_signin`),
      // not a lane `request_connection` can show.
      if (lane.id === "browser-credential") continue;
      assert.ok(declared.has(lane.id), `${recipe.id} uses the ${lane.id} lane without declaring it`);
    }
  }
});

test("an integration whose detect label isn't a binary gets no binary to look for", () => {
  const reviews = HUB_SPECIALIST_TEMPLATES.find(
    (template) => template.provision.kind === "cli" && template.provision.toolKey === "gbp",
  );
  if (!reviews) return; // the catalog no longer ships a gbp-provisioned specialist
  assert.equal(buildSpecialistRecipe(reviews, lookup).integration?.binary, null);
});

test("no prompt text crosses into a recipe", () => {
  const recipe = buildSpecialistRecipe(getSpecialistTemplate("gws")!, lookup) as Record<string, unknown>;
  assert.equal("instructions" in recipe, false);
  assert.equal("profileHtml" in recipe, false);
});

test("other-language names ride as aliases, so a Japanese or Chinese search finds the specialist", () => {
  const recipe = buildSpecialistRecipe(getSpecialistTemplate("receptionist")!, lookup);
  assert.equal(recipe.name, "Receptionist Rosa");
  assert.deepEqual(recipe.aliases, ["受付 Rosa", "前台 Rosa"]);
  for (const template of HUB_SPECIALIST_TEMPLATES) {
    const aliases = buildSpecialistRecipe(template, lookup).aliases ?? [];
    assert.ok(!aliases.includes(template.copy.en.name), `${template.slug} repeats its English name`);
    assert.equal(new Set(aliases).size, aliases.length, `${template.slug} repeats an alias`);
  }
});
