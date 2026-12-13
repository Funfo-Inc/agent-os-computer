import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchPerson, normalizePersonName, type NamedMember } from "./person-match";

const AYA = "11111111-1111-4111-8111-111111111111";
const AYAKO = "22222222-2222-4222-8222-222222222222";
const HANA = "33333333-3333-4333-8333-333333333333";
const TANAKA = "44444444-4444-4444-8444-444444444444";
const NAMELESS = "55555555-5555-4555-8555-555555555555";

const MEMBERS: NamedMember[] = [
  { userId: AYA, name: "Aya" },
  { userId: AYAKO, name: "Ayako Sato" },
  { userId: HANA, name: "Hana Mori" },
  { userId: TANAKA, name: "田中 太郎" },
  { userId: NAMELESS, name: null },
];

function picked(query: string): string | null {
  const result = matchPerson(query, MEMBERS);
  return result.ok ? result.member.userId : null;
}

describe("matchPerson", () => {
  it("takes the whole name first, so a name inside a longer one is not ambiguous", () => {
    assert.equal(picked("Aya"), AYA);
    assert.equal(picked("aya"), AYA);
    assert.equal(picked("@Aya"), AYA);
  });

  it("matches the whole name with the spaces left out", () => {
    assert.equal(picked("hanamori"), HANA);
    assert.equal(picked("田中太郎"), TANAKA);
  });

  it("matches one word or part of a name when that finds one member", () => {
    assert.equal(picked("Hana"), HANA);
    assert.equal(picked("Sato"), AYAKO);
    assert.equal(picked("田中"), TANAKA);
    assert.equal(picked("ＨＡＮＡ"), HANA);
  });

  it("asks instead of guessing when several members match", () => {
    const result = matchPerson("ay", MEMBERS);
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.reason, "several");
    assert.deepEqual(
      !result.ok && result.reason === "several" ? result.candidates.map((m) => m.userId) : [],
      [AYA, AYAKO],
    );
  });

  it("takes a member's user id, and only a member's", () => {
    assert.equal(picked(NAMELESS), NAMELESS);
    assert.equal(picked(HANA.toUpperCase()), HANA);
    assert.equal(picked("99999999-9999-4999-8999-999999999999"), null);
  });

  it("finds nobody for an unknown or empty name", () => {
    assert.deepEqual(matchPerson("Bob", MEMBERS), { ok: false, reason: "none" });
    assert.deepEqual(matchPerson("  @ ", MEMBERS), { ok: false, reason: "none" });
  });

  it("normalizes width, case, spaces and a leading @", () => {
    assert.equal(normalizePersonName("  @Ｈａｎａ   Mori "), "hana mori");
  });
});
