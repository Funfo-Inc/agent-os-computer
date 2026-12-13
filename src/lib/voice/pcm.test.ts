import assert from "node:assert/strict";
import { test } from "node:test";

import { floatToPcm16Base64, pcm16Base64ToFloat, VOICE_SAMPLE_RATE } from "./pcm";

// Conversion errors here are silently wrong rather than loudly broken: the wrong
// endianness or a missing clamp still produces audio, it just sounds like
// static. Round-tripping is the only way to catch that without ears.

test("a round trip preserves the signal", () => {
  const input = new Float32Array([0, 0.5, -0.5, 0.25, -0.25, 1, -1]);
  const out = pcm16Base64ToFloat(floatToPcm16Base64(input));
  assert.equal(out.length, input.length);
  for (let i = 0; i < input.length; i += 1) {
    // 16-bit quantization: one step is ~3e-5.
    assert.ok(Math.abs(out[i]! - input[i]!) < 1e-4, `sample ${i}: ${out[i]} vs ${input[i]}`);
  }
});

test("the full scale maps to the Int16 endpoints, not past them", () => {
  // Scaling +1 by 0x8000 would wrap to -32768 — full volume would come out as
  // full-negative, a click on every peak.
  const bytes = Buffer.from(floatToPcm16Base64(new Float32Array([1, -1])), "base64");
  assert.equal(bytes.readInt16LE(0), 32767);
  assert.equal(bytes.readInt16LE(2), -32768);
});

test("out-of-range samples clip instead of wrapping", () => {
  // Browsers do emit slightly out-of-range samples. Without the clamp these
  // wrap to the opposite sign and a loud moment becomes a burst of noise.
  const bytes = Buffer.from(floatToPcm16Base64(new Float32Array([1.5, -1.5])), "base64");
  assert.equal(bytes.readInt16LE(0), 32767);
  assert.equal(bytes.readInt16LE(2), -32768);
});

test("samples are little-endian, as the session's audio/pcm expects", () => {
  // Big-endian would be the classic silent failure here: still audio, but
  // static. `setInt16` truncates toward zero rather than rounding, so the
  // expected value is trunc — a half-LSB difference, inaudible, but the test
  // has to agree with the implementation or it fails on the .5 boundary.
  const bytes = Buffer.from(floatToPcm16Base64(new Float32Array([0.5])), "base64");
  const value = Math.trunc(0.5 * 0x7fff);
  assert.equal(bytes[0], value & 0xff);
  assert.equal(bytes[1], (value >> 8) & 0xff);
});

test("a truncated frame drops the dangling byte instead of reading past it", () => {
  // Three bytes = one whole sample plus half of another.
  const out = pcm16Base64ToFloat(Buffer.from([0x00, 0x40, 0x11]).toString("base64"));
  assert.equal(out.length, 1);
});

test("large frames convert without blowing the call stack", () => {
  // A spread over the byte array would throw here; a few seconds at 24 kHz is
  // already past the argument limit.
  const big = new Float32Array(VOICE_SAMPLE_RATE * 3).fill(0.25);
  const out = pcm16Base64ToFloat(floatToPcm16Base64(big));
  assert.equal(out.length, big.length);
  assert.ok(Math.abs(out[out.length - 1]! - 0.25) < 1e-4);
});

test("empty input is not an error", () => {
  assert.equal(floatToPcm16Base64(new Float32Array(0)), "");
  assert.equal(pcm16Base64ToFloat("").length, 0);
});
