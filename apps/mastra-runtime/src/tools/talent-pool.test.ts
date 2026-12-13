import assert from "node:assert/strict";
import { test } from "node:test";

import type { SpecialistRecipe } from "./specialist-recipes.js";
import {
  TALENT_OFFER_TOOL_ID,
  TALENT_SCOUTING_SYSTEM_PROMPT,
  offerFromRecipes,
  ownInstanceSlug,
  queryWords,
  scoutTalentPool,
  talentOfferTool,
  textHasWord,
} from "./talent-pool.js";

const recipe = (over: Partial<SpecialistRecipe>): SpecialistRecipe => ({
  id: "x",
  name: "X",
  category: "Other",
  summary: "",
  tools: [],
  skills: [],
  lanes: [],
  mcp: [],
  integration: null,
  secrets: [],
  ...over,
});

const POOL = [
  recipe({
    id: "freee",
    name: "Bookkeeper Fumi",
    aliases: ["経理 Fumi"],
    category: "Finance",
    summary: "Files receipts and books expenses in freee.",
    tools: ["freee_receipt_upload"],
    lanes: [{ lane: "freee" }],
  }),
  recipe({
    id: "receptionist",
    name: "Receptionist Rosa",
    aliases: ["受付 Rosa", "前台 Rosa"],
    category: "Communication",
    summary: "Answers your phone: greets callers, takes messages, transfers calls.",
    tools: ["phone_call"],
  }),
  recipe({
    id: "google-ads",
    name: "Ads Ada",
    category: "Marketing",
    summary: "Reports on Google Ads campaigns.",
    tools: ["google_ads_query"],
    lanes: [{ lane: "google-ads" }],
  }),
  recipe({ id: "crm", name: "CRM Carl", category: "Sales", summary: "Uploads leads.", coming_soon: true }),
];

test("query words drop punctuation, filler and one-letter words, and dedupe", () => {
  assert.deepEqual(queryWords("Do you know someone, who can be our receptionist? receptionist"), [
    "know",
    "receptionist",
  ]);
  assert.deepEqual(queryWords("受付、接待・前台"), ["受付", "接待", "前台"]);
  assert.deepEqual(queryWords("lark_cli"), ["lark_cli"]);
});

test("Latin words match at a word start; CJK matches anywhere", () => {
  assert.equal(textHasWord("Answers calls and takes messages", "call"), true);
  assert.equal(textHasWord("Files uploads", "ads"), false);
  assert.equal(textHasWord("google_ads_query", "ads"), true);
  assert.equal(textHasWord("受付 Rosa", "受付"), true);
});

test("the thread's synonym bag finds the receptionist first", () => {
  const hits = scoutTalentPool(
    POOL,
    "receptionist front desk visitor greeting intake routing calls phone reservations concierge reception 受付 接待 前台",
  );
  assert.equal(hits[0]?.id, "receptionist");
  assert.deepEqual(Object.keys(hits[0]!).sort(), ["category", "id", "name", "summary"]);
});

test("Japanese and Chinese names match, including inside an unbroken sentence", () => {
  assert.deepEqual(scoutTalentPool(POOL, "前台").map((m) => m.id), ["receptionist"]);
  assert.deepEqual(scoutTalentPool(POOL, "受付をしてくれる人").map((m) => m.id), ["receptionist"]);
  assert.deepEqual(scoutTalentPool(POOL, "経理担当を探して").map((m) => m.id), ["freee"]);
});

test("one weak hit is not enough for a multi-word query", () => {
  // "phone_call" is a tool id (weight 1); "weather" matches nothing.
  assert.deepEqual(scoutTalentPool(POOL, "weather phone_call"), []);
  assert.deepEqual(scoutTalentPool(POOL, "phone_call").map((m) => m.id), ["receptionist"]);
});

test("coming-soon specialists never surface, and the limit holds", () => {
  assert.deepEqual(scoutTalentPool(POOL, "crm leads"), []);
  assert.equal(scoutTalentPool(POOL, "receipts calls ads", { limit: 2 }).length, 2);
  assert.deepEqual(scoutTalentPool(POOL, "   "), []);
});

test("the caller's own copy is marked by its exact instance slug", () => {
  assert.equal(ownInstanceSlug("receptionist", ["receptionist-1a2b3c4d"]), "receptionist-1a2b3c4d");
  assert.equal(ownInstanceSlug("receptionist", ["receptionist"]), "receptionist");
  assert.equal(ownInstanceSlug("github", ["github-reviewer"]), null);
  const [match] = scoutTalentPool(POOL, "receptionist", { ownedSlugs: ["receptionist-1a2b3c4d"] });
  assert.equal(match?.on_your_team, "receptionist-1a2b3c4d");
});

test("talent_offer vouches for a known specialist by id or name", () => {
  const byId = offerFromRecipes(POOL, "Receptionist");
  assert.equal(byId.ok, true);
  assert.equal(byId.specialist, "receptionist");
  assert.match(byId.note, /card for Receptionist Rosa/);
  assert.equal(offerFromRecipes(POOL, "receptionist rosa").specialist, "receptionist");
});

test("talent_offer refuses unknown and coming-soon specialists softly", () => {
  const unknown = offerFromRecipes(POOL, "concierge");
  assert.equal(unknown.ok, false);
  assert.match(unknown.note, /freee, receptionist, google-ads\.$/);
  const soon = offerFromRecipes(POOL, "crm");
  assert.equal(soon.ok, false);
  assert.match(soon.note, /coming soon/);
});

test("talent_offer refuses without a web chat to hang the card on", async () => {
  const execute = talentOfferTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<{ ok: boolean; note: string }>;
  const result = await execute({ specialist: "receptionist" }, { requestContext: { get: () => undefined } });
  assert.equal(result.ok, false);
  assert.match(result.note, /Talent → Talent pool/);
});

test("the scouting guidance names the order and the card tool", () => {
  assert.match(TALENT_SCOUTING_SYSTEM_PROMPT, /\(1\) The team[\s\S]*\(2\) The Talent pool[\s\S]*\(3\)/);
  assert.ok(TALENT_SCOUTING_SYSTEM_PROMPT.includes(`\`${TALENT_OFFER_TOOL_ID}\``));
});
