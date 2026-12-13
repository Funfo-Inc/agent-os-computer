import assert from "node:assert/strict";
import { test } from "node:test";

import { restorePageSize } from "./browser-record";

// The page as the recorder leaves it: Playwright keeps one size for it, and
// only sends the browser a size that differs from the one it kept.
function page(kept: { width: number; height: number } | null = { width: 1280, height: 800 }) {
  const it = {
    kept,
    sent: [] as string[],
    context: () => ({ newCDPSession: async () => ({}) }),
    viewportSize: () => it.kept,
    setViewportSize: async (size: { width: number; height: number }) => {
      if (it.kept?.width === size.width && it.kept.height === size.height) return;
      it.kept = size;
      it.sent.push(`${size.width}x${size.height}`);
    },
  };
  return it;
}

const FALLBACK = { width: 1280, height: 800 };

test("asking Playwright for the size it already keeps sends nothing, which is why a clip left the page wrong", async () => {
  const it = page();
  await it.setViewportSize({ width: 1280, height: 800 });
  assert.deepEqual(it.sent, []);
});

test("the size goes back by way of another one, so Playwright sends it again", async () => {
  const it = page();
  assert.equal(await restorePageSize(it, FALLBACK), true);
  assert.deepEqual(it.sent, ["1280x801", "1280x800"]);
  assert.deepEqual(it.kept, { width: 1280, height: 800 });
});

test("a page the live view made taller goes back to that height, not to the browser's own", async () => {
  const it = page({ width: 1280, height: 1189 });
  assert.equal(await restorePageSize(it, FALLBACK), true);
  assert.deepEqual(it.sent, ["1280x1190", "1280x1189"]);
});

test("a page with no size of its own gets the one the clip was made at", async () => {
  const it = page(null);
  assert.equal(await restorePageSize(it, FALLBACK), true);
  assert.deepEqual(it.kept, { width: 1280, height: 800 });
});

test("a size someone else gave the page meanwhile is left alone", async () => {
  const it = page();
  const set = it.setViewportSize;
  let calls = 0;
  it.setViewportSize = async (size) => {
    await set(size);
    calls += 1;
    // The live view fits the page to its panel between the two steps.
    if (calls === 1) await set({ width: 1280, height: 1035 });
  };
  assert.equal(await restorePageSize(it, FALLBACK), true);
  assert.deepEqual(it.kept, { width: 1280, height: 1035 });
  assert.equal(calls, 1);
});

test("a page that is gone, or that cannot be resized, is left as it is", async () => {
  const gone = page();
  gone.setViewportSize = async () => {
    throw new Error("Target page, context or browser has been closed");
  };
  assert.equal(await restorePageSize(gone, FALLBACK), false);
  assert.equal(await restorePageSize({ context: () => ({ newCDPSession: async () => ({}) }) }, FALLBACK), false);
});
