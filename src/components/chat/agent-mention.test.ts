import assert from "node:assert/strict";
import { test } from "node:test";
import { dictionaries } from "@/lib/i18n/dictionary";

import {
  MAX_MENTIONED_AGENTS,
  appendMentionDirective,
  buildAgentMentionDirective,
  filterMentionableAgents,
  findMentionTokenAtCaret,
  formatMentionInsertion,
  matchMentionTokens,
  mentionAliasesFor,
  mentionedAgents,
  type MentionableAgent,
} from "@/components/chat/agent-mention";
import {
  AGENT_MENTION_TAG,
  TEMPLATE_BLOCK_TAGS,
  collapseTemplateBlocks,
  splitTemplateBlocks,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";

const ROSTER: MentionableAgent[] = [
  { slug: "research-assistant", name: "Research Assistant" },
  { slug: "sales", name: "Sales" },
  { slug: "sales-ops", name: "Sales Ops" },
  { slug: "kanri", name: "管理者" },
];

const identity = (key: string, values?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (match, token) => String(values?.[token] ?? match));

test("caret token opens on a word-start @ and carries the typed query", () => {
  assert.deepEqual(findMentionTokenAtCaret("@res", 4), {
    start: 0,
    end: 4,
    query: "res",
  });
  assert.deepEqual(findMentionTokenAtCaret("ask @sal", 8), {
    start: 4,
    end: 8,
    query: "sal",
  });
  // One space keeps a two-word name reachable.
  assert.deepEqual(findMentionTokenAtCaret("@Sales O", 8), {
    start: 0,
    end: 8,
    query: "Sales O",
  });
});

test("caret token stays closed where an @ isn't a mention", () => {
  assert.equal(findMentionTokenAtCaret("wei@example.com", 15), null);
  assert.equal(findMentionTokenAtCaret("no mention here", 15), null);
  // Typed on past the mention into ordinary prose.
  assert.equal(findMentionTokenAtCaret("@sales can you check this", 25), null);
  // A bare "@" used as punctuation.
  assert.equal(findMentionTokenAtCaret("@ 5pm", 5), null);
  assert.equal(findMentionTokenAtCaret("@a\nb", 4), null);
  assert.equal(findMentionTokenAtCaret(`@${"x".repeat(41)}`, 42), null);
});

test("suggestions rank prefix matches ahead of substring matches", () => {
  const found = filterMentionableAgents(ROSTER, "sales");
  assert.deepEqual(
    found.map((agent) => agent.slug),
    ["sales", "sales-ops"],
  );
  // An empty query lists the roster; a slug prefix matches too.
  assert.equal(filterMentionableAgents(ROSTER, "").length, ROSTER.length);
  assert.deepEqual(
    filterMentionableAgents(ROSTER, "research-").map((a) => a.slug),
    ["research-assistant"],
  );
  assert.deepEqual(
    filterMentionableAgents(ROSTER, "assistant").map((a) => a.slug),
    ["research-assistant"],
  );
  assert.deepEqual(filterMentionableAgents(ROSTER, "nobody"), []);
});

test("suggestions list the whole roster unless a limit is asked for", () => {
  const big = Array.from({ length: 30 }, (_, i) => ({
    slug: `agent-${String(i).padStart(2, "0")}`,
    name: `Agent ${i}`,
  }));
  // The menu scrolls; it never hides agents past a row count (a default cap
  // of 8 used to hide two thirds of this roster).
  assert.equal(filterMentionableAgents(big, "").length, 30);
  assert.equal(filterMentionableAgents(big, "agent").length, 30);
  assert.equal(filterMentionableAgents(big, "", 8).length, 8);
  // A slug fragment the name doesn't carry still finds the agent.
  assert.deepEqual(
    filterMentionableAgents(big, "-07").map((agent) => agent.slug),
    ["agent-07"],
  );
});

test("seeded managers answer to their role in every locale", () => {
  // A member seeded before the rename: legacy slug, Japanese name — nothing
  // in the row itself contains "agent".
  const legacy = mentionAliasesFor("assistant-c639fcc9");
  assert.ok(legacy.includes("Agent Manager"));
  assert.ok(legacy.includes("agent-manager"));
  assert.ok(legacy.includes("エージェントマネージャー"));
  assert.ok(legacy.includes("智能体经理"));
  assert.ok(mentionAliasesFor("agent-manager-e896aff3").includes("Agent Manager"));
  const pm = mentionAliasesFor("project-manager-c639fcc9");
  assert.ok(pm.includes("Project Manager"));
  assert.ok(pm.includes("プロジェクトマネージャー"));
  assert.ok(!pm.includes("Agent Manager"));
  // Only the seeded pair: an ordinary agent, or a hashless clone hint, gets none.
  assert.deepEqual(mentionAliasesFor("browser-c639fcc9"), []);
  assert.deepEqual(mentionAliasesFor("assistant"), []);
  assert.deepEqual(mentionAliasesFor("administrator"), []);
});

test("suggestions match aliases, ranked like names", () => {
  const roster: MentionableAgent[] = [
    { slug: "browser-c639fcc9", name: "Browser Ben" },
    {
      slug: "assistant-c639fcc9",
      name: "エージェントマネージャー",
      aliases: mentionAliasesFor("assistant-c639fcc9"),
    },
    {
      slug: "project-manager-c639fcc9",
      name: "プロジェクトマネージャー",
      aliases: mentionAliasesFor("project-manager-c639fcc9"),
    },
  ];
  // `@agent` finds the Japanese-named, legacy-slugged Agent Manager first.
  assert.deepEqual(
    filterMentionableAgents(roster, "agent").map((agent) => agent.slug),
    ["assistant-c639fcc9"],
  );
  assert.deepEqual(
    filterMentionableAgents(roster, "Agent Man").map((agent) => agent.slug),
    ["assistant-c639fcc9"],
  );
  // The Chinese role name reaches it too, as a substring match.
  assert.deepEqual(
    filterMentionableAgents(roster, "经理").map((agent) => agent.slug),
    ["assistant-c639fcc9", "project-manager-c639fcc9"],
  );
  // An English-named manager is reachable by its Japanese role name.
  const english: MentionableAgent[] = [
    { slug: "agent-manager-e896aff3", name: "Agent Manager", aliases: mentionAliasesFor("agent-manager-e896aff3") },
  ];
  assert.equal(filterMentionableAgents(english, "エージェント").length, 1);
  // Aliases are menu-only: the inserted text is still the name.
  assert.equal(formatMentionInsertion(roster[1]!, roster), "@エージェントマネージャー ");
});

test("mentions resolve by name or slug, longest match first", () => {
  assert.deepEqual(
    matchMentionTokens("ping @Sales Ops about @research-assistant", ROSTER).map(
      (match) => [match.agent.slug, match.start, match.end],
    ),
    [
      ["sales-ops", 5, 15],
      ["research-assistant", 22, 41],
    ],
  );
  // Case-insensitive, and a CJK name ends without needing a space after it.
  assert.deepEqual(
    matchMentionTokens("@研究 @管理者です", [
      { slug: "kanri", name: "管理者" },
    ]).map((match) => match.agent.slug),
    ["kanri"],
  );
  assert.deepEqual(
    matchMentionTokens("@SALES done", ROSTER).map((m) => m.agent.slug),
    ["sales"],
  );
});

test("a handle nobody answers to is not a mention", () => {
  // `@Sales-Ops` would match "sales" as a prefix, but the boundary check keeps
  // an unknown handle whole rather than half-resolving it.
  assert.deepEqual(matchMentionTokens("@Sales-Support please", ROSTER), []);
  assert.deepEqual(matchMentionTokens("wei@sales.com", ROSTER), []);
  assert.deepEqual(matchMentionTokens("nothing here", ROSTER), []);
  assert.deepEqual(matchMentionTokens("@sales", []), []);
});

test("a CJK character before the @ is a word boundary, so spaceless prose still mentions", () => {
  const roster: MentionableAgent[] = [
    ...ROSTER,
    { slug: "lark-7310b81e", name: "Lark スペシャリスト" },
  ];
  // The message that went out as plain text: Chinese prose runs straight into
  // the @, and the name is followed by more prose.
  assert.deepEqual(
    matchMentionTokens(
      "根据这两个情报@Lark スペシャリスト  让他查找副本中是否有这个案件信息",
      roster,
    ).map((m) => [m.agent.slug, m.start, m.end]),
    [["lark-7310b81e", 7, 20]],
  );
  // Japanese: a particle before, a particle after.
  assert.deepEqual(
    matchMentionTokens("これを@管理者に頼んで", roster).map((m) => m.agent.slug),
    ["kanri"],
  );
  // Korean syllables, CJK punctuation and fullwidth punctuation all open one.
  assert.deepEqual(
    matchMentionTokens("확인@Sales。@Sales Ops！@研究", roster).map((m) => m.agent.slug),
    ["sales", "sales-ops"],
  );
  // The email guard is untouched: an ASCII local part never opens a mention.
  assert.deepEqual(matchMentionTokens("wei@sales.com か hana.sato@sales", roster), []);
  assert.deepEqual(matchMentionTokens("mail_to@sales-ops", roster), []);
  // The caret menu opens off the same rule, so typing 「情报@La」 offers Lark.
  assert.deepEqual(findMentionTokenAtCaret("情报@La", 5), { start: 2, end: 5, query: "La" });
  assert.equal(findMentionTokenAtCaret("wei@ex", 6), null);
});

test("mentionedAgents de-duplicates and caps the fan-out", () => {
  assert.deepEqual(
    mentionedAgents("@sales and @Sales again, plus @sales-ops", ROSTER).map(
      (agent) => agent.slug,
    ),
    ["sales", "sales-ops"],
  );
  const wide = Array.from({ length: MAX_MENTIONED_AGENTS + 2 }, (_, index) => ({
    slug: `agent-${index}`,
    name: `Agent ${index}`,
  }));
  const body = wide.map((agent) => `@${agent.slug}`).join(" ");
  assert.equal(mentionedAgents(body, wide).length, MAX_MENTIONED_AGENTS);
});

test("the inserted mention is the plain text the draft shows", () => {
  assert.equal(
    formatMentionInsertion({ slug: "research-assistant", name: "Research Assistant" }),
    "@Research Assistant ",
  );
  // Two agents answering to one name would resolve to whichever came first,
  // so a duplicated name is written as the (unique) slug instead.
  const twins: MentionableAgent[] = [
    { slug: "sales-emea", name: "Sales" },
    { slug: "sales-apac", name: "Sales" },
  ];
  assert.equal(formatMentionInsertion(twins[0]!, twins), "@sales-emea ");
  assert.deepEqual(
    mentionedAgents(formatMentionInsertion(twins[1]!, twins), twins).map((a) => a.slug),
    ["sales-apac"],
  );
  // Round trip: what the menu inserts is what the send-time scan resolves.
  const draft = `please ${formatMentionInsertion(ROSTER[0]!)}take this`;
  assert.deepEqual(
    mentionedAgents(draft, ROSTER).map((agent) => agent.slug),
    ["research-assistant"],
  );
});

test("a send with mentions carries the directive in its own block", () => {
  const typed = "please get the Q3 numbers from @Sales";
  const sent = appendMentionDirective(typed, typed, ROSTER, identity);
  // The user's words are untouched and come first — the mention reads the way
  // it was typed, and the instruction rides behind it.
  assert.ok(sent.startsWith(`${typed}\n\n`));
  const parts = splitTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS);
  assert.deepEqual(
    parts.map((part) => part.kind),
    ["text", "template"],
  );
  assert.equal(
    parts.find((part) => part.kind === "template")?.id,
    AGENT_MENTION_TAG,
  );
  // Display surfaces drop the block entirely: `@Sales` already says it.
  assert.equal(collapseTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS), typed);
});

test("a send with no resolvable mention is left exactly as typed", () => {
  const typed = "email wei@example.com about @nobody";
  assert.equal(appendMentionDirective(typed, typed, ROSTER, identity), typed);
  assert.equal(appendMentionDirective(typed, typed, [], identity), typed);
});

test("a slash command and a mention travel as two blocks", () => {
  const typed = "and loop in @Sales Ops";
  const withCommand = `${wrapTemplateBlock("create-skill", "canned prompt")}\n\n${typed}`;
  const sent = appendMentionDirective(withCommand, typed, ROSTER, identity);
  assert.deepEqual(
    splitTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS)
      .filter((part) => part.kind === "template")
      .map((part) => (part.kind === "template" ? part.id : "")),
    ["create-skill", AGENT_MENTION_TAG],
  );
  assert.equal(
    collapseTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS),
    `/create-skill ${typed}`,
  );
});

test("the directive names every mentioned agent by slug", () => {
  const directive = buildAgentMentionDirective(
    [ROSTER[0]!, ROSTER[1]!],
    identity,
  );
  assert.match(directive, /agent_run/);
  assert.match(directive, /Research Assistant \(`research-assistant`\)/);
  assert.match(directive, /Sales \(`sales`\)/);
});

test("every mention locale preserves the collaboration and file-handoff tool identifiers", () => {
  for (const dictionary of [undefined, dictionaries.ja, dictionaries["zh-CN"]]) {
    const directive = buildAgentMentionDirective([ROSTER[0]!], (key, values) => {
      if (dictionary) assert.ok(dictionary[key], "mention guidance must be translated");
      return identity(dictionary?.[key] ?? key, values);
    });
    for (const identifier of ["agent_run", "thread_id", "drive_upload", "drive_download"]) {
      assert.ok(directive.includes(`\`${identifier}\``), `missing ${identifier}`);
    }
    assert.match(directive, /research-assistant/);
    assert.doesNotMatch(directive, /one call per agent/);
  }
});

test("match offsets index the original text, not a lowercased copy", () => {
  // `"İ".toLowerCase()` is two code units, so a lowercased COPY of the draft
  // drifts out of sync with the original from that character on. Scanning the
  // copy while slicing the original loses the mention entirely (every offset
  // past the İ is off by one) — and where it does still match, it tints the
  // wrong range in the composer mirror, whose one job is staying aligned.
  const roster = [
    { slug: "izmir-ops", name: "İzmir Ops" },
    { slug: "sales", name: "Sales" },
  ];
  const value = "İzmir Ops is up — ask @Sales about it";

  const matches = matchMentionTokens(value, roster);

  assert.deepEqual(
    matches.map((m) => m.agent.slug),
    ["sales"],
    "the mention after an İ was dropped",
  );
  assert.equal(value.slice(matches[0]!.start, matches[0]!.end), "@Sales");
});
