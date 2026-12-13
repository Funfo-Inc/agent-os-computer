import assert from "node:assert/strict";
import test from "node:test";

import {
  activeMentionQuery,
  formatMention,
  mentionedAgentSlugs,
  mentionedUserIds,
  mentionsEveryone,
  mentionsToMarkdownLinks,
  mentionsToPlainText,
  normalizeAgentMentions,
  normalizeEveryoneMentions,
  parseMentionHref,
  parseMentions,
  splitMentionSegments,
} from "./mentions";

const USER_ID = "3f7c1e2a-9b4d-4c5e-8a1f-2b3c4d5e6f70";

test("formatMention round-trips through parseMentions", () => {
  const token = formatMention({ kind: "user", ref: USER_ID, label: "Wei" });
  assert.equal(token, `<@u:${USER_ID}|Wei>`);
  assert.deepEqual(parseMentions(`hey ${token} ping`), [
    { kind: "user", ref: USER_ID, label: "Wei" },
  ]);
});

test("formatMention strips characters that would break the token", () => {
  const token = formatMention({ kind: "agent", ref: "daily-digest", label: "Da|ily>Digest" });
  assert.equal(token, "<@a:daily-digest|Da ily Digest>");
  assert.deepEqual(parseMentions(token), [
    { kind: "agent", ref: "daily-digest", label: "Da ily Digest" },
  ]);
});

test("a label is optional", () => {
  assert.equal(formatMention({ kind: "agent", ref: "digest" }), "<@a:digest>");
  assert.deepEqual(parseMentions("<@a:digest>"), [
    { kind: "agent", ref: "digest", label: null },
  ]);
});

test("parseMentions de-duplicates and preserves document order", () => {
  const body = `<@a:digest|D> hi <@u:${USER_ID}|Wei> and <@a:digest|D> again`;
  assert.deepEqual(
    parseMentions(body).map((m) => `${m.kind}:${m.ref}`),
    ["agent:digest", `user:${USER_ID}`],
  );
});

test("parseMentions drops refs of the wrong shape", () => {
  assert.deepEqual(parseMentions("<@u:not-a-uuid|X>"), []);
  assert.deepEqual(parseMentions("<@a:has spaces>"), []);
  assert.deepEqual(parseMentions("<@a:-leading-dash>"), []);
});

test("mentionedUserIds / mentionedAgentSlugs split by kind", () => {
  const body = `<@u:${USER_ID}|Wei> please loop in <@a:digest|Digest>`;
  assert.deepEqual(mentionedUserIds(body), [USER_ID]);
  assert.deepEqual(mentionedAgentSlugs(body), ["digest"]);
});

test("mentionsToPlainText prefers the directory, then the embedded label", () => {
  const body = `<@u:${USER_ID}|Stale Name> ask <@a:digest|Digest> and <@a:ghost>`;
  const names = new Map([[`user:${USER_ID}`, "Hana Sato"]]);
  assert.equal(mentionsToPlainText(body, names), "@Hana Sato ask @Digest and @ghost");
});

test("mentionsToPlainText works without a directory", () => {
  assert.equal(mentionsToPlainText(`<@u:${USER_ID}|Wei> hi`), "@Wei hi");
});

test("splitMentionSegments interleaves text and mentions", () => {
  const segments = splitMentionSegments(`hi <@a:digest|Digest>!`);
  assert.deepEqual(segments, [
    { type: "text", value: "hi " },
    { type: "mention", mention: { kind: "agent", ref: "digest", label: "Digest" } },
    { type: "text", value: "!" },
  ]);
});

test("splitMentionSegments leaves a body without mentions in one run", () => {
  assert.deepEqual(splitMentionSegments("no mentions here"), [
    { type: "text", value: "no mentions here" },
  ]);
});

test("activeMentionQuery finds the query the caret is inside", () => {
  const value = "ping @dig";
  assert.deepEqual(activeMentionQuery(value, value.length), { start: 5, query: "dig" });
  assert.deepEqual(activeMentionQuery("@", 1), { start: 0, query: "" });
});

test("activeMentionQuery ignores emails and completed mentions", () => {
  assert.equal(activeMentionQuery("mail wei@example.com", 20), null);
  assert.equal(activeMentionQuery("@dig now what", 13), null);
  assert.equal(activeMentionQuery("<@a:digest|Digest> ", 19), null);
});

test("the everyone broadcast token parses, formats and renders", () => {
  const token = formatMention({ kind: "everyone", ref: "everyone", label: "everyone" });
  assert.equal(token, "<@e:everyone|everyone>");
  assert.deepEqual(parseMentions(`heads up ${token}`), [
    { kind: "everyone", ref: "everyone", label: "everyone" },
  ]);
  assert.equal(mentionsEveryone(`heads up ${token}`), true);
  assert.equal(mentionsToPlainText(`hi <@e:everyone>`), "hi @everyone");
  assert.deepEqual(splitMentionSegments("hi <@e:everyone>!"), [
    { type: "text", value: "hi " },
    { type: "mention", mention: { kind: "everyone", ref: "everyone", label: null } },
    { type: "text", value: "!" },
  ]);
});

test("an everyone token with any other ref is inert", () => {
  assert.deepEqual(parseMentions("<@e:somebody|Somebody>"), []);
  assert.equal(mentionsEveryone("<@e:somebody>"), false);
  // It renders as plain text, exactly like other malformed tokens.
  assert.deepEqual(splitMentionSegments("<@e:somebody>"), [
    { type: "text", value: "<@e:somebody>" },
  ]);
});

test("everyone mentions don't leak into user or agent lists", () => {
  const body = `<@e:everyone> and <@u:${USER_ID}|Wei> and <@a:digest|Digest>`;
  assert.deepEqual(mentionedUserIds(body), [USER_ID]);
  assert.deepEqual(mentionedAgentSlugs(body), ["digest"]);
});

test("a typed @everyone becomes the broadcast token", () => {
  assert.equal(normalizeEveryoneMentions("@everyone standup in 5"), "<@e:everyone> standup in 5");
  assert.equal(normalizeEveryoneMentions("heads up @everyone!"), "heads up <@e:everyone>!");
  assert.equal(normalizeEveryoneMentions("ship it\n@everyone"), "ship it\n<@e:everyone>");
  assert.equal(mentionsEveryone(normalizeEveryoneMentions("@Everyone please read")), true);
});

test("normalizing @everyone leaves everything that isn't one alone", () => {
  // Already a token: normalizing is idempotent, so a re-save can't double it.
  const token = "<@e:everyone> ping";
  assert.equal(normalizeEveryoneMentions(token), token);
  assert.equal(normalizeEveryoneMentions(normalizeEveryoneMentions("@everyone hi")), "<@e:everyone> hi");
  // Mid-word: an address and a plural, neither a mention.
  assert.equal(normalizeEveryoneMentions("mail ops@everyone.example"), "mail ops@everyone.example");
  assert.equal(normalizeEveryoneMentions("@everyones lunch"), "@everyones lunch");
  // Other tokens survive untouched, including one whose label says everyone.
  const mixed = `<@u:${USER_ID}|everyone> and <@a:digest|Digest>`;
  assert.equal(normalizeEveryoneMentions(mixed), mixed);
});

test("normalizing @everyone rewrites every occurrence", () => {
  assert.equal(
    normalizeEveryoneMentions("@everyone and again @everyone"),
    "<@e:everyone> and again <@e:everyone>",
  );
});

const BOB = { slug: "screenshot-bob", name: "スクリーンショット Bob" };
const DIGEST = { slug: "daily-digest", name: "Digest" };

test("normalizeAgentMentions turns a typed @slug or @Name into the agent token", () => {
  assert.equal(
    normalizeAgentMentions("@screenshot-bob can you grab this?", [BOB]),
    "<@a:screenshot-bob|スクリーンショット Bob> can you grab this?",
  );
  assert.equal(
    normalizeAgentMentions("ping @スクリーンショット Bob please", [BOB]),
    "ping <@a:screenshot-bob|スクリーンショット Bob> please",
  );
  // Case-insensitive, and the label is the live name, not what was typed.
  assert.equal(
    normalizeAgentMentions("(@DIGEST)", [DIGEST]),
    "(<@a:daily-digest|Digest>)",
  );
});

test("normalizeAgentMentions rewrites only the agents it is given", () => {
  assert.equal(normalizeAgentMentions("@daily-digest and @screenshot-bob", [BOB]), "@daily-digest and <@a:screenshot-bob|スクリーンショット Bob>");
  assert.equal(normalizeAgentMentions("@daily-digest", []), "@daily-digest");
});

test("normalizeAgentMentions respects word boundaries on both sides", () => {
  // An address is not a mention, and neither is a longer handle.
  assert.equal(normalizeAgentMentions("mail ops@digest.example", [DIGEST]), "mail ops@digest.example");
  assert.equal(normalizeAgentMentions("@digests are due", [DIGEST]), "@digests are due");
  assert.equal(normalizeAgentMentions("@daily-digest-v2 is new", [DIGEST]), "@daily-digest-v2 is new");
  // A Japanese honorific is how the name is written in a sentence.
  assert.equal(
    normalizeAgentMentions("@Digestさん、お願いします", [DIGEST]),
    "<@a:daily-digest|Digest>さん、お願いします",
  );
  // Markdown emphasis may wrap the handle.
  assert.equal(normalizeAgentMentions("**@Digest** please", [DIGEST]), "**<@a:daily-digest|Digest>** please");
});

test("normalizeAgentMentions prefers the longest handle and leaves tokens alone", () => {
  const bob = { slug: "bob", name: "Bob" };
  assert.equal(
    normalizeAgentMentions("@スクリーンショット Bob and @Bob", [bob, BOB]),
    "<@a:screenshot-bob|スクリーンショット Bob> and <@a:bob|Bob>",
  );
  const already = "<@a:daily-digest|Digest> and <@u:" + USER_ID + "|Wei>";
  assert.equal(normalizeAgentMentions(already, [DIGEST]), already);
  // Twice is the same as once.
  const once = normalizeAgentMentions("@Digest", [DIGEST]);
  assert.equal(normalizeAgentMentions(once, [DIGEST]), once);
});

test("normalizeAgentMentions escapes handles that carry regex characters", () => {
  const cpp = { slug: "cpp-helper", name: "C++ Helper (beta)" };
  assert.equal(
    normalizeAgentMentions("ask @C++ Helper (beta) first", [cpp]),
    "ask <@a:cpp-helper|C++ Helper (beta)> first",
  );
});

test("mentionsToMarkdownLinks renders tokens as fragment links the renderer can chip", () => {
  const body = `hi <@u:${USER_ID}|Wei>, <@a:daily-digest|Digest> and <@e:everyone>`;
  const out = mentionsToMarkdownLinks(body, (mention) => ({
    label: mention.kind === "agent" ? "Daily Digest" : mention.label ?? mention.ref,
    isMe: mention.kind === "user" && mention.ref === USER_ID,
  }));
  assert.equal(
    out,
    `hi [@Wei](#mention:me), [@Daily Digest](#mention:agent:daily-digest) and [@everyone](#mention:everyone:everyone)`,
  );
  assert.deepEqual(parseMentionHref("#mention:me"), { isMe: true });
  assert.deepEqual(parseMentionHref("#mention:agent:daily-digest"), { isMe: false });
  assert.equal(parseMentionHref("https://example.com"), null);
  assert.equal(parseMentionHref(undefined), null);
});

test("mentionsToMarkdownLinks escapes link-breaking characters in labels", () => {
  const out = mentionsToMarkdownLinks("<@a:digest|x>", () => ({ label: "a[b]c\\d", isMe: false }));
  assert.equal(out, "[@a\\[b\\]c\\\\d](#mention:agent:digest)");
});
