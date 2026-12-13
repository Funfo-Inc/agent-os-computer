import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";

import { GITHUB_SCOPE_SETS } from "./github-scope";
import {
  CONNECTION_LANES,
  connectionLaneById,
  connectionLanesForAgent,
  connectionLanesForTools,
  isOauthPopupLane,
  pickOauthPreset,
  resolveTemplateLaneScope,
} from "./lanes";

// The lane registry is the single source of "which connections does this
// agent need" (docs/plans/connection-lanes.md) — these tests pin the
// derivation rules every surface (checklist, routes, badge) builds on.

const ids = (lanes: ReturnType<typeof connectionLanesForTools>) => lanes.map((l) => l.id);

test("each tool family maps to its lane", () => {
  assert.deepEqual(ids(connectionLanesForTools(["gbp_list_reviews"])), ["gbp"]);
  assert.deepEqual(ids(connectionLanesForTools(["freee_receipt_upload"])), ["freee"]);
  assert.deepEqual(ids(connectionLanesForTools(["gws_pull_token"])), ["gws"]);
  assert.deepEqual(ids(connectionLanesForTools(["github_pull_token"])), ["github"]);
  assert.deepEqual(ids(connectionLanesForTools(["google_ads_query"])), ["google-ads"]);
  assert.deepEqual(ids(connectionLanesForTools(["funfo_pos_daily_sales"])), ["funfo-pos"]);
  assert.deepEqual(ids(connectionLanesForTools(["lark_auth_setup"])), ["lark"]);
  assert.deepEqual(
    ids(connectionLanesForTools(["slack_search_messages", "slack_post_message"])),
    ["slack"],
  );
});

test("multi-lane agents get EVERY matching lane, in registry order", () => {
  // The Google Sheets reconciliation specialist: gws + funfo POS side by side
  // — first-match-wins would hide one of them.
  assert.deepEqual(
    ids(connectionLanesForTools(["funfo_pos_daily_sales", "gws_pull_token"])),
    ["gws", "funfo-pos"],
  );
  assert.deepEqual(
    ids(connectionLanesForTools(["gbp_list_reviews", "freee_receipt_upload"])),
    ["gbp", "freee"],
  );
});

test("generic tools shared with other integrations imply no lane", () => {
  assert.deepEqual(ids(connectionLanesForTools(["show_qr"])), []);
  assert.deepEqual(ids(connectionLanesForTools(["lark_send_message"])), []);
  assert.deepEqual(ids(connectionLanesForTools([])), []);
  assert.deepEqual(ids(connectionLanesForTools(null)), []);
});

test("the Lark specialist derives the lark lane like every other agent", () => {
  // Its old carve-out (QR-walkthrough-as-the-one-front-door) was removed
  // 2026-08-19: connection state is ambient composer chips now, and a
  // specialist with no chip read as "nothing to connect".
  assert.deepEqual(
    ids(
      connectionLanesForAgent({
        slug: "lark-c639fcc9",
        tool_names: ["lark_auth_setup", "lark_auth_confirm", "show_qr"],
        template_id: "lark",
      }),
    ),
    ["lark"],
  );
  assert.deepEqual(
    ids(connectionLanesForAgent({ slug: "lark", tool_names: ["lark_auth_setup"] })),
    ["lark"],
  );
  // Hand-/admin-created agents carrying the Lark tools keep the row too —
  // same self-serve connect UI as the freee specialists.
  assert.deepEqual(
    ids(
      connectionLanesForAgent({
        slug: "daily-digest",
        tool_names: ["lark_auth_setup", "lark_auth_confirm", "show_qr"],
        template_id: null,
      }),
    ),
    ["lark"],
  );
  // A template-less agent whose slug matches NO template (e.g. a legacy slug
  // whose template was retired) keeps its tool-derived lanes, registry-ordered.
  assert.deepEqual(
    ids(
      connectionLanesForAgent({
        slug: "sales-reconciliation-abc123",
        tool_names: ["funfo_pos_daily_sales", "lark_auth_setup"],
        template_id: null,
      }),
    ),
    ["funfo-pos", "lark"],
  );
});

test("template lane declarations are the fallback when tool_names are not hydrated", () => {
  // Resolved through the real specialist registry, so this fails loudly if
  // the reviews template is renamed or drops its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "reviews" })),
    ["gbp"],
  );
  // A retired/unknown template_id contributes no fallback lanes.
  assert.deepEqual(
    ids(
      connectionLanesForAgent({
        tool_names: null,
        template_id: "sales-reconciliation-gsheets",
      }),
    ),
    [],
  );
  // Tools win — no duplicate row when both signals agree.
  assert.deepEqual(
    ids(
      connectionLanesForAgent({
        tool_names: ["gbp_list_reviews"],
        template_id: "reviews",
      }),
    ),
    ["gbp"],
  );
  assert.deepEqual(ids(connectionLanesForAgent(null)), []);
});

test("template lane scopes resolve template_id-first, slug second, default last", () => {
  // No shipped template currently declares a lane SCOPE (the scoped
  // sales-reconciliation pair was retired) — narrowing coverage returns with
  // the next scoped template. The resolution order itself still holds:
  // the full-workspace gws specialist declares its lane with NO scope.
  assert.equal(resolveTemplateLaneScope("gws-abc123", null, "gws"), undefined);
  // A retired/unknown template_id resolves nothing.
  assert.equal(
    resolveTemplateLaneScope("sales-reconciliation-abc123", "sales-reconciliation-gsheets", "gws"),
    undefined,
  );
  // Template-less agents get the lane default (undefined ⇒ consumer default).
  assert.equal(resolveTemplateLaneScope("my-custom-agent", null, "gws"), undefined);
  assert.equal(resolveTemplateLaneScope("my-custom-agent", null, "lark"), undefined);
});

test("lane lookup and flow guards", () => {
  assert.equal(connectionLaneById("funfo-pos")?.flow, "credential-paste");
  assert.equal(connectionLaneById("nope"), null);
  assert.deepEqual(
    CONNECTION_LANES.filter(isOauthPopupLane).map((l) => l.id),
    ["gbp", "freee", "gws", "github", "google-ads", "google-analytics", "linkedin", "youtube", "tiktok"],
  );
});

test("the youtube specialist and its tools need the youtube sign-in", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // youtube template is renamed or drops its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "youtube" })),
    ["youtube"],
  );
  assert.deepEqual(ids(connectionLanesForTools(["youtube_upload", "youtube_comments"])), ["youtube"]);
  assert.equal(connectionLaneById("youtube")?.flow, "oauth-popup");
});

test("Momo and the Cloud Expense tools need the mf-expense sign-in, a paste-then-sign-in card", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // moneyforward template drops its tools or its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "moneyforward" })),
    ["mf-expense"],
  );
  assert.deepEqual(ids(connectionLanesForTools(["mf_expense_expenses", "mf_expense_add_expense"])), ["mf-expense"]);
  // Not an oauth-popup lane: the card takes the customer's own app keys first.
  assert.equal(connectionLaneById("mf-expense")?.flow, "credential-paste");
  // The クラウド会計 MCP stays an MCP connection, never this lane.
  assert.deepEqual(ids(connectionLanesForTools(["moneyforward_list_journals"])), []);
});

test("the linkedin specialist and its tools need the linkedin sign-in", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // linkedin template is renamed or drops its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "linkedin" })),
    ["linkedin"],
  );
  assert.deepEqual(ids(connectionLanesForTools(["linkedin_post", "linkedin_my_posts"])), ["linkedin"]);
  assert.equal(connectionLaneById("linkedin")?.flow, "oauth-popup");
});

test("the google-ads specialist declares its lane with the single adwords consent", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // google-ads template is renamed or drops its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "google-ads" })),
    ["google-ads"],
  );
  // The lane has one scope and no presets — nothing to narrow.
  assert.equal(resolveTemplateLaneScope("google-ads-abc123", "google-ads", "google-ads"), undefined);
});

test("the google-analytics specialist and its tools need the google-analytics sign-in", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // template is renamed or drops its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "google-analytics" })),
    ["google-analytics"],
  );
  // Both halves of the agent's tools land on the one lane.
  assert.deepEqual(
    ids(connectionLanesForTools(["google_analytics_report", "search_console_performance"])),
    ["google-analytics"],
  );
  assert.equal(connectionLaneById("google-analytics")?.flow, "oauth-popup");
  // One consent (Analytics + Search Console, read-only) and no presets.
  assert.equal(
    resolveTemplateLaneScope("google-analytics-abc123", "google-analytics", "google-analytics"),
    undefined,
  );
});

test("the github specialist declares its lane and takes the full repo scope", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // github template is renamed or drops its lane entry.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "github" })),
    ["github"],
  );
  // No declared scope ⇒ the handler's lane default (the full `repo` preset).
  assert.equal(resolveTemplateLaneScope("github-abc123", "github", "github"), undefined);
});

test("the github card offers exactly the three presets the lane serves", () => {
  // The chooser's ids are the `scope` the connect POST sends, so they must be
  // the scope-set names the handler accepts (`GITHUB_SCOPE_SETS`), and each
  // preset must carry the copy the card renders. The card lists them in its
  // own order (narrowest first), so compare as sets.
  const lane = connectionLaneById("github");
  assert.ok(lane && isOauthPopupLane(lane));
  const presets = lane.oauthCard.presets ?? [];
  assert.deepEqual(
    presets.map((p) => p.id).sort(),
    [...GITHUB_SCOPE_SETS].sort(),
  );
  for (const preset of presets) {
    assert.ok(preset.label && preset.description && preset.badge, `preset ${preset.id} copy`);
    for (const key of [preset.label, preset.description, preset.badge, ...(preset.nextStep ? [preset.nextStep] : [])]) {
      assert.ok(key in dictionaries.ja, `ja translation for "${key}"`);
      assert.ok(key in dictionaries["zh-CN"], `zh-CN translation for "${key}"`);
    }
  }
});

test("a card starts on the connection's preset, then the template's, then the lane's, then the first offered", () => {
  const lane = connectionLaneById("github");
  assert.ok(lane && isOauthPopupLane(lane));
  const presets = lane.oauthCard.presets ?? [];
  const byId = (id: string) => presets.find((preset) => preset.id === id)!;
  const [read, write, repo] = [byId("read"), byId("write"), byId("repo")];
  assert.ok(read && write && repo);
  // The chooser lists the narrowest first; an agent that names nothing still starts on full access.
  assert.deepEqual(presets.map((preset) => preset.id), ["read", "write", "repo"]);
  assert.equal(lane.oauthCard.defaultPreset, "repo");
  const all = [read, write, repo];
  const laneDefault = lane.oauthCard.defaultPreset;
  // A reconnect keeps what it had, even when the template says otherwise.
  assert.equal(pickOauthPreset(all, { preset: "read", defaultScope: null }, laneDefault)?.id, "read");
  assert.equal(pickOauthPreset(all, { preset: "repo", defaultScope: "write" }, laneDefault)?.id, "repo");
  // A fresh connect follows the template default, else the lane's default, else the first offered.
  assert.equal(pickOauthPreset(all, { preset: null, defaultScope: "write" }, laneDefault)?.id, "write");
  assert.equal(pickOauthPreset(all, { preset: null, defaultScope: null }, laneDefault)?.id, "repo");
  assert.equal(pickOauthPreset(all, { preset: null, defaultScope: null })?.id, "read");
  // Only an OFFERED preset is ever picked — an app that isn't registered
  // leaves its template on the lane default, and the lane default on the first.
  assert.equal(pickOauthPreset([read, repo], { preset: null, defaultScope: "write" }, laneDefault)?.id, "repo");
  assert.equal(pickOauthPreset([repo], { preset: "read", defaultScope: "read" }, laneDefault)?.id, "repo");
  assert.equal(pickOauthPreset([read, write], { preset: "repo", defaultScope: null }, laneDefault)?.id, "read");
  assert.equal(pickOauthPreset([], { preset: "repo", defaultScope: null }, laneDefault), null);
});

test("the GitHub App presets say the repositories are picked on GitHub next; full access does not", () => {
  const lane = connectionLaneById("github");
  assert.ok(lane && isOauthPopupLane(lane));
  const nextStep = Object.fromEntries(
    (lane.oauthCard.presets ?? []).map((preset) => [preset.id, preset.nextStep ?? null]),
  );
  assert.ok(nextStep.read);
  assert.ok(nextStep.write);
  assert.equal(nextStep.repo, null);
});

/**
 * Lanes that render the brand wordmark instead of a mark, because we ship no
 * asset for the provider (`laneLogo` falls back to `lane.brand` text). An
 * explicit list so a NEW lane still fails the logo assertion below rather than
 * quietly shipping a text chip.
 */
const WORDMARK_ONLY_LANES = new Set(["exa", "salesforce", "aws"]);

test("every checklist lane declares the row copy it renders", () => {
  for (const lane of CONNECTION_LANES.filter((l) => l.checklistRow)) {
    assert.ok(lane.subtitle, `lane ${lane.id} needs a subtitle i18n key`);
    if (WORDMARK_ONLY_LANES.has(lane.id)) {
      assert.ok(lane.brand, `lane ${lane.id} renders its brand name — it must have one`);
      continue;
    }
    assert.ok(lane.logo, `lane ${lane.id} needs a logo`);
  }
});

test("the exa lane follows the research tools, not the optional search backup", () => {
  // An agent that READS pages, or runs Exa's research agent, researches for a
  // living, so it wants a key (and a metered quota) of its own.
  assert.deepEqual(ids(connectionLanesForTools(["exa_get_contents"])), ["exa"]);
  assert.deepEqual(ids(connectionLanesForTools(["exa_agent_run"])), ["exa"]);
  assert.deepEqual(
    ids(connectionLanesForTools(["exa_web_search", "exa_get_contents", "exa_agent_run"])),
    ["exa"],
  );
  // `exa_web_search` ALONE is the Zengin specialist's optional bank-name
  // backup — it works with no Exa key at all, so a checklist row would claim
  // its setup is incomplete when nothing is missing.
  assert.deepEqual(ids(connectionLanesForTools(["exa_web_search"])), []);
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "zengin" })),
    [],
  );
  // The research specialist declares the lane, so a row shows before its
  // tool_names hydrate.
  assert.deepEqual(
    ids(connectionLanesForAgent({ tool_names: null, template_id: "exa-research" })),
    ["exa"],
  );
});

test("every checklist lane composes a canned connect ask (the composer chip's prompt)", async () => {
  // The chip's click hands the agent `buildConnectionRequestPrompt(t, lane)` —
  // it must produce a lane-id-carrying sentence for EVERY lane that can render
  // a chip (all checklistRow lanes), even ones without a subtitle.
  const { buildConnectionRequestPrompt } = await import("./connection-request-prompt");
  const t = (key: string, values?: Record<string, string | number>) =>
    key.replace(/\{(\w+)\}/g, (match, token) => String(values?.[token] ?? match));
  for (const lane of CONNECTION_LANES.filter((l) => l.checklistRow)) {
    const prompt = buildConnectionRequestPrompt(t, lane);
    assert.ok(prompt.includes(lane.brand), lane.id);
    assert.ok(prompt.includes(`(${lane.id})`), lane.id);
  }
});

test("the slack lane is the agent's own Slack sign-in, with its own card", () => {
  const lane = connectionLaneById("slack");
  assert.equal(lane?.flow, "app-install");
  assert.equal(lane?.checklistRow, true);
  assert.equal(lane && isOauthPopupLane(lane), false);
  // The registry subtitle is translated in every locale like the rest.
  assert.ok(dictionaries.ja[lane!.subtitle!]);
  assert.ok(dictionaries["zh-CN"][lane!.subtitle!]);
});

test("no two checklist lanes share a brand, so two chips never read the same", () => {
  // gws and gbp were both "Google": an agent carrying both showed two
  // "Connect Google" chips, and once connected two Google logos whose hover
  // text read the same.
  const seen = new Map<string, string>();
  for (const lane of CONNECTION_LANES.filter((l) => l.checklistRow)) {
    const other = seen.get(lane.brand);
    assert.equal(other, undefined, `${lane.id} and ${other} both read "${lane.brand}"`);
    seen.set(lane.brand, lane.id);
  }
  assert.equal(connectionLaneById("gws")?.brand, "Google Workspace");
  assert.equal(connectionLaneById("gbp")?.brand, "Google Business Profile");
});

test("the Google lanes' card copy names the product, in every locale", () => {
  for (const id of ["gws", "gbp"] as const) {
    const lane = connectionLaneById(id);
    assert.ok(lane && isOauthPopupLane(lane), id);
    const card = lane.oauthCard;
    for (const key of [card.connectLabel, card.reconnectLabel, card.connectedLabel, card.reconnectDescription]) {
      assert.ok(key.includes(lane.brand), `${id}: "${key}" doesn't name ${lane.brand}`);
      assert.ok(dictionaries.ja[key], `${id}: no ja for "${key}"`);
      assert.ok(dictionaries["zh-CN"][key], `${id}: no zh-CN for "${key}"`);
    }
  }
  // The brand that has a local name is rendered through t().
  assert.ok(dictionaries.ja["Google Business Profile"]);
  assert.ok(dictionaries["zh-CN"]["Google Business Profile"]);
});

test("LINE りん and the line tools need the LINE card, a credential paste", () => {
  // Resolved through the real specialist registry, so this fails loudly if the
  // line template drops its tools or its lane entry.
  assert.deepEqual(ids(connectionLanesForAgent({ tool_names: null, template_id: "line" })), ["line"]);
  assert.deepEqual(
    ids(connectionLanesForTools(["line_followers", "line_push", "line_rich_menu", "line_stats"])),
    ["line"],
  );
  assert.equal(connectionLaneById("line")?.flow, "credential-paste");
  // LINE is reachable from the chip, the Connections tab and the in-chat card.
  assert.equal(connectionLaneById("line")?.checklistRow, true);
});
