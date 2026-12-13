import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INLINE_BINARY_MIN_CHARS,
  inlineBinaryNote,
  looksLikeInlineBinary,
  newInlineBinaryTally,
  withoutInlineBinary,
  type InlineBinaryLimits,
} from "./inline-binary.js";

/** `bytes` of file content as base64, not all one character. */
function base64Of(bytes: number): string {
  const buffer = Buffer.alloc(bytes);
  for (let index = 0; index < bytes; index += 1) buffer[index] = (index * 31 + 7) % 251;
  return buffer.toString("base64");
}

const KEEP_NONE: InlineBinaryLimits = { keepPieceChars: 0, keepTotalChars: 0 };
const KB = 1024;

describe("looksLikeInlineBinary", () => {
  it("is true for a file's bytes as base64, bare or as a data URL", () => {
    const data = base64Of(100 * KB);
    assert.equal(looksLikeInlineBinary(data), true);
    assert.equal(looksLikeInlineBinary(`data:image/png;base64,${data}`), true);
    assert.equal(looksLikeInlineBinary(`data:application/pdf;name=scan.pdf;base64,${data}`), true);
    // URL-safe base64 too.
    assert.equal(looksLikeInlineBinary(data.replaceAll("+", "-").replaceAll("/", "_")), true);
  });

  it("is false for a short one, whatever it holds", () => {
    assert.equal(looksLikeInlineBinary(base64Of(1 * KB)), false);
    assert.equal(looksLikeInlineBinary("x".repeat(INLINE_BINARY_MIN_CHARS - 1)), false);
  });

  it("is false for long text of any kind", () => {
    const prose = "The quick brown fox jumps over the lazy dog. ".repeat(4000);
    const json = JSON.stringify(Array.from({ length: 6000 }, (_, id) => ({ id, name: `row${id}` })));
    const japanese = "請求書の金額を確認しました。".repeat(8000);
    const html = "<tr><td>2026-11-12</td><td>1,200</td></tr>\n".repeat(3000);
    for (const text of [prose, json, japanese, html]) {
      assert.ok(text.length > INLINE_BINARY_MIN_CHARS);
      assert.equal(looksLikeInlineBinary(text), false);
    }
  });

  it("is false when only the start looks encoded", () => {
    const mixed = base64Of(40 * KB) + " and then the log goes on in plain words. ".repeat(2000);
    assert.equal(looksLikeInlineBinary(mixed), false);
  });
});

describe("withoutInlineBinary", () => {
  it("returns the same value when there is nothing to take out", () => {
    const value = { text: "hello", rows: [{ id: 1 }, { id: 2 }], when: new Date(0) };
    assert.equal(withoutInlineBinary(value, KEEP_NONE), value);
  });

  it("replaces a file's bytes with a note that says how big it was", () => {
    const data = base64Of(300 * KB);
    const value = { text: "pages/p1.png (307200 bytes, image/png)", mediaType: "image/png", data };

    const tally = newInlineBinaryTally();
    const trimmed = withoutInlineBinary(value, KEEP_NONE, tally);

    assert.deepEqual(trimmed, {
      text: value.text,
      mediaType: "image/png",
      data: "[file contents not shown: 300 KB]",
    });
    assert.deepEqual(tally, { keptChars: 0, omittedChars: data.length, omittedCount: 1 });
  });

  it("writes sizes people can read", () => {
    assert.equal(inlineBinaryNote(base64Of(2_900_000).length), "[file contents not shown: 2.8 MB]");
    assert.equal(inlineBinaryNote(base64Of(100).length), "[file contents not shown: 1 KB]");
  });

  it("does not change the value it was given, and shares what it did not touch", () => {
    const data = base64Of(100 * KB);
    const untouched = { rows: [1, 2, 3] };
    const value = { result: { data }, untouched, list: [{ data }, { note: "kept" }] };
    const before = JSON.stringify(value);

    const trimmed = withoutInlineBinary(value, KEEP_NONE);

    assert.equal(JSON.stringify(value), before);
    assert.notEqual(trimmed, value);
    assert.equal(trimmed.untouched, untouched);
    assert.equal(trimmed.list[1], value.list[1]);
    assert.ok(String(trimmed.list[0]!.data).startsWith("[file contents not shown"));
  });

  it("keeps a piece that fits, and stops keeping once the allowance is used", () => {
    const small = base64Of(60 * KB);
    const limits: InlineBinaryLimits = { keepPieceChars: 200 * KB, keepTotalChars: small.length * 2 };
    const value = { pictures: [small, small, small, base64Of(400 * KB)] };

    const tally = newInlineBinaryTally();
    const trimmed = withoutInlineBinary(value, limits, tally);

    assert.equal(trimmed.pictures[0], small);
    assert.equal(trimmed.pictures[1], small);
    assert.ok(trimmed.pictures[2]!.startsWith("[file contents not shown"));
    assert.ok(trimmed.pictures[3]!.startsWith("[file contents not shown"));
    assert.equal(tally.keptChars, small.length * 2);
    assert.equal(tally.omittedCount, 2);
  });

  it("always takes out the copy made for the model, however small", () => {
    const small = base64Of(60 * KB);
    const generous: InlineBinaryLimits = { keepPieceChars: 10 * KB * KB, keepTotalChars: 10 * KB * KB };
    const value = {
      result: { base64: small },
      providerMetadata: { mastra: { modelOutput: { value: [{ type: "media", data: small }] } } },
    };

    const trimmed = withoutInlineBinary(value, generous);

    assert.equal(trimmed.result.base64, small);
    assert.ok(trimmed.providerMetadata.mastra.modelOutput.value[0]!.data.startsWith("[file contents not shown"));
  });

  it("takes out raw bytes as well as encoded ones", () => {
    const bytes = new Uint8Array(200 * KB).fill(9);
    const trimmed = withoutInlineBinary({ data: bytes }, KEEP_NONE) as { data: unknown };
    assert.equal(typeof trimmed.data, "string");
    // A few bytes are not a file.
    const few = new Uint8Array(16);
    assert.equal((withoutInlineBinary({ data: few }, KEEP_NONE) as { data: unknown }).data, few);
  });

  it("shares one allowance across calls that pass the same tally", () => {
    const small = base64Of(60 * KB);
    const limits: InlineBinaryLimits = { keepPieceChars: 200 * KB, keepTotalChars: small.length };
    const tally = newInlineBinaryTally();

    const first = withoutInlineBinary({ data: small }, limits, tally);
    const second = withoutInlineBinary({ data: small }, limits, tally);

    assert.equal(first.data, small);
    assert.ok(second.data.startsWith("[file contents not shown"));
  });
});
