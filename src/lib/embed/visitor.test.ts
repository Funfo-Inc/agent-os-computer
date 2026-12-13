import assert from "node:assert/strict";
import { test } from "node:test";

import { embedVisitorVerdict, isEmbedVisitorIn } from "./visitor";

test("an ordinary account is never an embed visitor", () => {
  assert.equal(isEmbedVisitorIn({ locale: "ja" }, "acme-hq"), false);
  assert.equal(isEmbedVisitorIn({ embed: null }, "acme-hq"), false);
  assert.equal(isEmbedVisitorIn({ embed: "" }, "acme-hq"), false);
  assert.equal(isEmbedVisitorIn(null, "acme-hq"), false);
  assert.equal(isEmbedVisitorIn(undefined, "acme-hq"), false);
});

test("an embed account is a visitor in the agent computer that created it", () => {
  assert.equal(isEmbedVisitorIn({ embed: "acme-partner" }, "acme-partner"), true);
  assert.equal(isEmbedVisitorIn({ embed: "Acme-Partner " }, "acme-partner"), true);
});

test("an embed account invited to another agent computer is a member there", () => {
  // The 2026-10-27 case: an embed partner's account joined another agent computer by
  // invitation, and the global stamp hid the member roster from them there.
  assert.equal(isEmbedVisitorIn({ embed: "acme-partner" }, "acme-hq"), false);
});

test("a stamp that names no agent computer fails closed", () => {
  assert.equal(isEmbedVisitorIn({ embed: true }, "acme-hq"), true);
  assert.equal(isEmbedVisitorIn({ embed: { source: "acme-partner" } }, "acme-hq"), true);
});

test("the embed mapping row makes an account a visitor whatever its metadata says", () => {
  // The hole this closes: `user_metadata` is the account's own, so a visitor
  // could clear the stamp with their session and be treated as a member.
  for (const userMetadata of [{}, { embed: null }, { embed: "" }, null, { embed: "another-computer" }]) {
    assert.equal(
      embedVisitorVerdict({ hasEmbedMapping: true, userMetadata, tenantSlug: "acme-partner" }),
      true,
    );
  }
});

test("without a mapping row the stamp still decides", () => {
  assert.equal(
    embedVisitorVerdict({ hasEmbedMapping: false, userMetadata: { embed: "acme-partner" }, tenantSlug: "acme-partner" }),
    true,
  );
  // An embed account invited to another agent computer has no mapping row
  // there and a stamp naming a different slug: an ordinary member.
  assert.equal(
    embedVisitorVerdict({ hasEmbedMapping: false, userMetadata: { embed: "acme-partner" }, tenantSlug: "acme-hq" }),
    false,
  );
  assert.equal(
    embedVisitorVerdict({ hasEmbedMapping: false, userMetadata: { locale: "ja" }, tenantSlug: "acme-hq" }),
    false,
  );
});
