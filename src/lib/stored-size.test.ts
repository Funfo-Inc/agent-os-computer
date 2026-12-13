import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";

import { readStoredSize, writeStoredSize } from "./stored-size";

const KEY = "agent-os-test-size";
const globals = globalThis as { window?: unknown };

function withStorage(storage: Partial<Storage>) {
  globals.window = { localStorage: storage };
}

function memoryStorage(): Partial<Storage> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

afterEach(() => {
  delete globals.window;
});

test("a dragged size comes back after a reload, rounded", () => {
  withStorage(memoryStorage());
  writeStoredSize(KEY, 480.6);
  assert.equal(readStoredSize(KEY, 240, 900), 481);
});

test("a saved size comes back within today's bounds, as the window may have shrunk", () => {
  withStorage(memoryStorage());
  writeStoredSize(KEY, 1200);
  assert.equal(readStoredSize(KEY, 240, 900), 900);
  writeStoredSize(KEY, 100);
  assert.equal(readStoredSize(KEY, 240, 900), 240);
});

test("nothing saved, or garbage, reads as nothing", () => {
  const storage = memoryStorage();
  withStorage(storage);
  assert.equal(readStoredSize(KEY, 240, 900), null);
  storage.setItem!(KEY, "wide");
  assert.equal(readStoredSize(KEY, 240, 900), null);
  writeStoredSize(KEY, Number.NaN);
  assert.equal(readStoredSize(KEY, 240, 900), null);
});

test("storage that refuses, or no window at all, never throws", () => {
  withStorage({
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  });
  assert.doesNotThrow(() => writeStoredSize(KEY, 480));
  assert.equal(readStoredSize(KEY, 240, 900), null);
  delete globals.window;
  assert.doesNotThrow(() => writeStoredSize(KEY, 480));
  assert.equal(readStoredSize(KEY, 240, 900), null);
});

// Source tripwires: each divider a person drags keeps its size across a reload.
test("the chat's side panel and an HQ group's thread pane save the size they are dragged to", () => {
  const chat = readFileSync(new URL("../components/chat/chat-page.tsx", import.meta.url), "utf8");
  assert.match(chat, /readStoredSize\(SIDE_PANEL_WIDTH_KEY/);
  assert.match(chat, /writeStoredSize\(SIDE_PANEL_WIDTH_KEY/);
  const feed = readFileSync(new URL("../components/feed/feed-page.tsx", import.meta.url), "utf8");
  assert.match(feed, /readStoredSize\(THREAD_WIDTH_KEY/);
  assert.match(feed, /writeStoredSize\(THREAD_WIDTH_KEY/);
});
