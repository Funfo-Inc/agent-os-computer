import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizePhoneNumber } from "./phone-number";

describe("normalizePhoneNumber", () => {
  it("keeps an international number, dropping spaces, dashes and brackets", () => {
    assert.equal(normalizePhoneNumber("+81 90-1234-5678"), "+819012345678");
    assert.equal(normalizePhoneNumber("+1 (415) 555-0123"), "+14155550123");
    assert.equal(normalizePhoneNumber("0081 90 1234 5678"), "+819012345678");
    assert.equal(normalizePhoneNumber("＋８１ ９０ １２３４ ５６７８"), "+819012345678");
  });

  it("turns a Japanese national number into +81 when that is the default", () => {
    assert.equal(normalizePhoneNumber("090-1234-5678", { defaultCallingCode: "81" }), "+819012345678");
    assert.equal(normalizePhoneNumber("０９０－１２３４－５６７８", { defaultCallingCode: "81" }), "+819012345678");
  });

  it("adds +1 to a ten-digit North American number", () => {
    assert.equal(normalizePhoneNumber("415 555 0123", { defaultCallingCode: "1" }), "+14155550123");
    assert.equal(normalizePhoneNumber("1 415 555 0123", { defaultCallingCode: "1" }), "+14155550123");
  });

  it("refuses what it can't make valid", () => {
    assert.equal(normalizePhoneNumber("090-1234-5678"), null);
    assert.equal(normalizePhoneNumber(""), null);
    assert.equal(normalizePhoneNumber("+0 123"), null);
    assert.equal(normalizePhoneNumber("hello"), null);
    assert.equal(normalizePhoneNumber("+1234567890123456"), null);
  });
});
