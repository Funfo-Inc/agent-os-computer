import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ownerReadyEmail } from "./computer-copy";
import { publicId } from "./ids";
import { renderComputerEvent } from "./render";
import { COMPUTER_NAME_MAX_CHARS, computerSlug, parseCreateComputer } from "./request";

const EXAMPLE = {
  external_id: "org_7731",
  name: "焼肉たなか",
  locale: "ja",
  owner: { email: "Admin@Example.com", name: "田中 健" },
  model_keys: { openai: "sk-test-123" },
};

function refusal(body: unknown): [number, string] {
  const parsed = parseCreateComputer(body);
  assert.equal(parsed.ok, false);
  return parsed.ok ? [0, ""] : [parsed.status, parsed.code];
}

test("the documented request to create a computer is accepted as written", () => {
  const parsed = parseCreateComputer(EXAMPLE);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.input, {
    externalId: "org_7731",
    name: "焼肉たなか",
    locale: "ja",
    owner: { email: "admin@example.com", name: "田中 健" },
    modelKeys: { openai: "sk-test-123" },
  });
});

test("the language defaults to Japanese, and the owner's name may be left out", () => {
  const parsed = parseCreateComputer({ ...EXAMPLE, locale: undefined, owner: { email: "admin@example.com" } });
  assert.ok(parsed.ok);
  assert.equal(parsed.input.locale, "ja");
  assert.equal(parsed.input.owner.name, null);
});

test("a computer needs its organization, a name, an owner's email and a model key", () => {
  assert.deepEqual(refusal(null), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, external_id: "" }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, name: "x".repeat(COMPUTER_NAME_MAX_CHARS + 1) }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, locale: "fr" }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, owner: {} }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, model_keys: {} }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, model_keys: { openai: null } }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, model_keys: { openai: "   " } }), [400, "invalid_request"]);
  assert.deepEqual(refusal({ ...EXAMPLE, model_keys: { gemini: "key" } }), [400, "invalid_request"], "only providers we take a key for");
});

test("the owner's email has to look like one: it decides who owns the computer", () => {
  for (const email of ["admin", "admin@", "@example.com", "admin@example", "a b@example.com", "admin@example.com, other@example.com", "admin@exa mple.com", "<admin@example.com>"]) {
    assert.deepEqual(refusal({ ...EXAMPLE, owner: { email } }), [400, "invalid_request"], email);
  }
  const padded = parseCreateComputer({ ...EXAMPLE, owner: { email: "  Tanaka.Ken+store@Example.co.jp " } });
  assert.ok(padded.ok);
  assert.equal(padded.input.owner.email, "tanaka.ken+store@example.co.jp", "trimmed and lowercased, so one mailbox is one account");
});

test("a name is one line, so it cannot write lines into the email or the web app", () => {
  const parsed = parseCreateComputer({ ...EXAMPLE, name: "Tanaka\nBcc: someone@example.com" });
  assert.ok(parsed.ok);
  assert.equal(parsed.input.name, "Tanaka Bcc: someone@example.com");
});

test("a new computer's address is readable where the name allows, and always its own", () => {
  assert.equal(computerSlug("Yakiniku Tanaka", "a1b2c3d4"), "yakiniku-tanaka-a1b2c3");
  assert.equal(computerSlug("焼肉たなか", "a1b2c3d4"), "team-a1b2c3", "a name with no Latin letters still gets an address");
  assert.equal(computerSlug("  --Café & Bar!!  ", "ZZ9900"), "cafe-bar-zz9900");
  const long = computerSlug("An extremely long organization name indeed", "abcdef");
  assert.ok(long.length <= 24, long);
  assert.match(long, /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/, "the shape the web app requires of a slug");
  assert.notEqual(computerSlug("Tanaka", "aaaaaa"), computerSlug("Tanaka", "bbbbbb"));
  assert.match(computerSlug("x", ""), /^x-0{6}$/);
});

const COMPUTER = "11111111-2222-4333-8444-555555555555";
const EVENT = "99999999-8888-4777-8666-555555555555";

test("a computer event says which organization it is about, and has no place in a conversation", () => {
  const ready = renderComputerEvent(
    { id: EVENT, type: "computer.ready", seq: null, created_at: "2026-11-19T00:00:00Z", payload: { external_id: "org_7731" } },
    { computerId: COMPUTER },
  );
  assert.deepEqual(ready, {
    id: publicId("evt", EVENT),
    type: "computer.ready",
    created_at: "2026-11-19T00:00:00Z",
    computer: publicId("cmp", COMPUTER),
    external_id: "org_7731",
    status: "ready",
    error: null,
  });
  assert.equal("seq" in ready, false);
  const failed = renderComputerEvent(
    { id: EVENT, type: "computer.failed", seq: null, created_at: "2026-11-19T00:00:00Z", payload: {} },
    { computerId: COMPUTER },
  );
  assert.equal(failed.status, "failed");
  assert.equal(failed.external_id, null);
  assert.ok(failed.error?.message.includes("retry"), "it says what to do, not what broke inside");
});

test("the owner's email says what was made, where it is and how to get in, in three languages", () => {
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const email = ownerReadyEmail({
      locale,
      computerName: "焼肉たなか",
      url: "https://www.agent-os.sh/team-a1b2c3",
      email: "admin@example.com",
    });
    assert.ok(email.subject.includes("焼肉たなか"), locale);
    for (const body of [email.text, email.html]) {
      assert.ok(body.includes("https://www.agent-os.sh/team-a1b2c3"), locale);
      assert.ok(body.includes("admin@example.com"), locale);
      assert.ok(body.includes("6"), `${locale}: the sign-in code is mentioned`);
    }
  }
  const escaped = ownerReadyEmail({ locale: "en", computerName: "<b>Tanaka</b> & Co", url: "https://www.agent-os.sh/x", email: "a@example.com" });
  assert.equal(escaped.html.includes("<b>Tanaka</b>"), false, "a name is text, never markup");
  assert.ok(escaped.text.includes("<b>Tanaka</b> & Co"));
});

// What the migration itself must hold (who may call what, what stays closed to
// a browser) is checked on the schema: supabase/tests/service_only_objects.test.sql.

const source = readFileSync("src/lib/client-api/computers.ts", "utf8");

test("an agent computer's record is deleted only after the machine is gone", () => {
  const rollback = /async function rollbackTenant\([\s\S]*?\n}\n/.exec(source)?.[0] ?? "";
  const destroyFails = rollback.indexOf("return false");
  const deletesRecord = rollback.indexOf('.from("tenants").delete()');
  assert.ok(destroyFails > 0 && deletesRecord > destroyFails, "a failed teardown returns before the record is touched");
});

test("only what this API created is ever rolled back by the cron", () => {
  const cron = /export async function failStaleClientComputers\([\s\S]*?\n}\n/.exec(source)?.[0] ?? "";
  assert.equal((cron.match(/\.eq\("created_by_api", true\)/g) ?? []).length, 2, "both the stale and the leftover query");
});
