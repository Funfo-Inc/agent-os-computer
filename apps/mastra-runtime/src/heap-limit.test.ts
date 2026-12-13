import assert from "node:assert/strict";
import { test } from "node:test";

import { heapLimitMiB } from "./heap-limit.js";

/**
 * Node stops its heap at about 4 GB however big the box is, so a 16 GB agent
 * computer ran out of JavaScript memory with most of its RAM free
 * (2026-11-17). The entrypoint sizes the heap to half the box instead.
 */

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
// What Node allows by itself: old space plus a little for the young generation.
const NODE_DEFAULT_2GB = 2096 * MIB;
const NODE_DEFAULT_4GB = 4144 * MIB;

const size = (memBytes: number, defaultLimitBytes: number, env: Record<string, string | undefined> = {}) =>
  heapLimitMiB({ memBytes, defaultLimitBytes, env });

test("a 16 GB box gets half its memory, not Node's 4 GB", () => {
  // A real 16 GB computer's limit: 15.26 GiB.
  assert.equal(size(15.26 * GIB, NODE_DEFAULT_4GB), 7813);
});

test("an 8 GB box gets 4 GB, not Node's 2 GB", () => {
  assert.equal(size(8 * GIB, NODE_DEFAULT_2GB), 4096);
});

test("a 4 GB box keeps Node's own limit: half the box is what Node already allows", () => {
  assert.equal(size(3.81 * GIB, 2000 * MIB), null);
  assert.equal(size(4 * GIB, NODE_DEFAULT_2GB), null);
});

test("the heap is never lowered below what Node picked", () => {
  assert.equal(size(6 * GIB, NODE_DEFAULT_4GB), null);
});

test("an operator's own --max-old-space-size wins", () => {
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { NODE_OPTIONS: "--max-old-space-size=6144" }), null);
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { NODE_OPTIONS: "--enable-source-maps --max_old_space_size=6144" }), null);
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { NODE_OPTIONS: "--enable-source-maps" }), 8192);
});

test("the share is tunable, capped, and 0 turns the sizing off", () => {
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { MASTRA_RUNTIME_HEAP_SHARE: "0.4" }), 6553);
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { MASTRA_RUNTIME_HEAP_SHARE: "0.95" }), 12288);
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { MASTRA_RUNTIME_HEAP_SHARE: "0" }), null);
  // Nonsense falls back to the default share rather than to no limit at all.
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { MASTRA_RUNTIME_HEAP_SHARE: "lots" }), 8192);
  assert.equal(size(16 * GIB, NODE_DEFAULT_4GB, { MASTRA_RUNTIME_HEAP_SHARE: "" }), 8192);
});

test("an unreadable box size keeps Node's default", () => {
  assert.equal(size(0, NODE_DEFAULT_4GB), null);
  assert.equal(size(Number.NaN, NODE_DEFAULT_4GB), null);
});
