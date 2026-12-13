import assert from "node:assert/strict";
import { test } from "node:test";

import { BrowserParking, shouldParkBrowser, type ParkCandidate, type ParkPage } from "./browser-park";

const LIMITS = { afterMs: 5 * 60_000, watchGraceMs: 10_000 };
const NOW = 1_000_000_000;

/** A browser nobody has touched for ten minutes or watched at all. */
function idle(over: Partial<ParkCandidate> = {}): ParkCandidate {
  return {
    running: true,
    inFlight: 0,
    recording: false,
    takeover: false,
    lastUsedAt: NOW - 10 * 60_000,
    lastWatchedAt: 0,
    hasTabs: true,
    parked: false,
    ...over,
  };
}

test("a browser unused past the limit and watched by nobody goes behind a blank tab", () => {
  assert.equal(shouldParkBrowser(idle(), NOW, LIMITS), true);
  assert.equal(shouldParkBrowser(idle({ lastUsedAt: NOW - LIMITS.afterMs }), NOW, LIMITS), true, "exactly at the limit");
});

test("a browser in any kind of use stays in front", () => {
  const cases: Array<[string, Partial<ParkCandidate>]> = [
    ["used a minute ago", { lastUsedAt: NOW - 60_000 }],
    ["a tool call or a person opening it in progress", { inFlight: 1 }],
    ["a clip being filmed", { recording: true }],
    ["a person at the controls", { takeover: true }],
    ["on someone's screen in the Browser tab", { lastWatchedAt: NOW - 1_000 }],
  ];
  for (const [why, over] of cases) assert.equal(shouldParkBrowser(idle(over), NOW, LIMITS), false, why);
});

test("nothing to hide: a closed browser, one with no tabs, one already parked", () => {
  assert.equal(shouldParkBrowser(idle({ running: false }), NOW, LIMITS), false);
  assert.equal(shouldParkBrowser(idle({ hasTabs: false }), NOW, LIMITS), false);
  assert.equal(shouldParkBrowser(idle({ parked: true }), NOW, LIMITS), false);
});

test("a view that stopped asking a while ago no longer counts as watching", () => {
  assert.equal(shouldParkBrowser(idle({ lastWatchedAt: NOW - 11_000 }), NOW, LIMITS), true);
});

test("afterMs 0 turns parking off", () => {
  assert.equal(shouldParkBrowser(idle({ lastUsedAt: 0 }), NOW, { ...LIMITS, afterMs: 0 }), false);
});

class FakeTab implements ParkPage {
  closed = false;
  constructor(
    readonly name: string,
    private readonly events: string[],
  ) {}
  async bringToFront(): Promise<void> {
    this.events.push(`front ${this.name}`);
  }
  async close(): Promise<void> {
    this.closed = true;
    this.events.push(`close ${this.name}`);
  }
  isClosed(): boolean {
    return this.closed;
  }
}

function parking(options: { newPage?: (events: string[]) => Promise<ParkPage | null>; stepMs?: number } = {}) {
  const events: string[] = [];
  const reserved: ParkPage[] = [];
  const conversations: Record<string, FakeTab> = { A: new FakeTab("A", events), B: new FakeTab("B", events) };
  let blanks = 0;
  const p = new BrowserParking({
    newPage: options.newPage ? () => options.newPage!(events) : async () => new FakeTab(`blank-${(blanks += 1)}`, events),
    reserve: (page) => reserved.push(page),
    // The named conversation's tab, else the one that browsed last (B here).
    front: (threadId) => (threadId && conversations[threadId]) || conversations.B || null,
    stepMs: options.stepMs,
  });
  return { p, events, reserved, conversations };
}

test("parking puts a reserved blank tab in front; unparking brings the conversation's tab back first, then closes it", async () => {
  const { p, events, reserved } = parking();
  assert.equal(await p.park(() => true), true);
  assert.equal(p.isParked(), true);
  assert.equal(reserved.length, 1, "kept out of the conversations' tabs");
  await p.unpark("A", "browser_click");
  assert.equal(p.isParked(), false);
  assert.deepEqual(events, ["front blank-1", "front A", "close blank-1"]);
});

test("without a conversation named, the tab that browsed last comes back", async () => {
  const { p, events } = parking();
  await p.park(() => true);
  await p.unpark(undefined, "a person is watching");
  assert.deepEqual(events, ["front blank-1", "front B", "close blank-1"]);
});

test("unparking a browser that is not parked touches nothing", async () => {
  const { p, events } = parking();
  await p.unpark("A", "browser_click");
  assert.deepEqual(events, []);
});

test("parking twice puts up one blank tab", async () => {
  const { p, events } = parking();
  assert.equal(await p.park(() => true), true);
  assert.equal(await p.park(() => true), false);
  assert.deepEqual(events, ["front blank-1"]);
});

test("a tool call arriving while the blank tab is still opening waits for it, then takes it down", async () => {
  let open!: (page: ParkPage) => void;
  const { p, events } = parking({
    newPage: () => new Promise<ParkPage>((resolve) => (open = resolve)),
  });
  const parked = p.park(() => true);
  // The step starts before the blank tab exists.
  const step = p.unpark("A", "browser_click");
  await Promise.resolve();
  open(new FakeTab("blank", events));
  await Promise.all([parked, step]);
  assert.equal(p.isParked(), false, "the step never acts on a hidden page");
  assert.deepEqual(events.slice(-2), ["front A", "close blank"]);
});

test("use that starts while the blank tab opens cancels the park", async () => {
  const { p, events } = parking();
  let inUse = false;
  const done = await p.park(() => {
    const eligible = !inUse;
    inUse = true; // a tool call arrives between the two checks
    return eligible;
  });
  assert.equal(done, false);
  assert.equal(p.isParked(), false);
  assert.deepEqual(events, ["close blank-1"], "the blank tab is closed, never brought in front");
});

test("a browser that closed took its blank tab with it", async () => {
  const { p } = parking();
  await p.park(() => true);
  // Evicted, wedged, or closed by the agent: Chromium is gone, and so is the tab.
  const blank = (p as unknown as { parked: FakeTab }).parked;
  blank.closed = true;
  assert.equal(p.isParked(), false);
  await p.unpark("A", "browser_goto");
});

test("a browser that is not running is not parked", async () => {
  const { p } = parking({ newPage: async () => null });
  assert.equal(await p.park(() => true), false);
  assert.equal(p.isParked(), false);
});

test("a browser too stuck to open a tab does not hold later steps behind the park", async () => {
  let late!: (page: ParkPage) => void;
  const { p, events } = parking({
    stepMs: 20,
    newPage: () => new Promise<ParkPage>((resolve) => (late = resolve)),
  });
  assert.equal(await p.park(() => true), false, "gives up after stepMs");
  await p.unpark("A", "browser_click"); // resolves: nothing is queued behind a hung step
  assert.equal(p.isParked(), false);
  // The tab Chromium finally opens is closed, never left in front.
  const tab = new FakeTab("late", events);
  late(tab);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(tab.closed, true);
});

test("a tab that will not come to the front is closed rather than left half-parked", async () => {
  const events: string[] = [];
  const stuck: ParkPage = {
    bringToFront: () => new Promise(() => undefined),
    close: async () => {
      events.push("close stuck");
    },
    isClosed: () => false,
  };
  const { p } = parking({ stepMs: 20, newPage: async () => stuck });
  assert.equal(await p.park(() => true), false);
  assert.equal(p.isParked(), false);
  assert.deepEqual(events, ["close stuck"]);
});
