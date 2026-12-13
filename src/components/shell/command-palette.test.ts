import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement as h } from "react";
import { JSDOM } from "jsdom";
import { LocaleProvider } from "@/lib/i18n";

import type { PaletteItem } from "./palette-items";

// One DOM for the file: react-dom keeps the window it was loaded with.
let ready: ReturnType<typeof setUp> | undefined;
const scrolledTo: string[] = [];

async function setUp() {
  const dom = new JSDOM("<main></main>", { url: "http://localhost/ws/hq/home", pretendToBeVisual: true });
  const w = dom.window;
  Object.assign(globalThis, {
    window: w, document: w.document, HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node,
    MutationObserver: w.MutationObserver, getComputedStyle: w.getComputedStyle.bind(w),
    requestAnimationFrame: w.requestAnimationFrame.bind(w), cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  // jsdom lays nothing out: every element counts as shown, and scrolling is recorded.
  Object.defineProperty(w.HTMLElement.prototype, "offsetParent", { get() { return this.parentNode; } });
  w.Element.prototype.scrollIntoView = function () { scrolledTo.push(this.textContent ?? ""); };
  const { createRoot } = await import("react-dom/client");
  const { CommandPalette } = await import("./command-palette");
  return { w, createRoot, CommandPalette };
}

const NoIcon = () => null;

async function mount(t: TestContext, rows: [id: string, label: string, group: PaletteItem["group"], hint?: string][]) {
  const { w, createRoot, CommandPalette } = await (ready ??= setUp());
  const ran: string[] = [];
  const closed: boolean[] = [];
  const toItems = (list: typeof rows): PaletteItem[] =>
    list.map(([id, label, group, hint = ""]) => ({ id, label, group, hint, icon: NoIcon, onRun: () => ran.push(id) }));
  const host = w.document.createElement("div");
  w.document.body.append(host);
  const root = createRoot(host);
  const render = (list: typeof rows) =>
    act(() => root.render(h(LocaleProvider, {
      initialLocale: "en",
      children: h(CommandPalette, { open: true, items: toItems(list), onOpenChange: (v: boolean) => closed.push(v) }),
    })));
  await render(rows);
  t.after(async () => { await act(() => root.unmount()); host.remove(); });

  const input = () => host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  const closeButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
  const row = (label: string) =>
    [...host.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.querySelector("span")?.textContent === label)!;
  return {
    w, host, ran, closed, render, input, closeButton, row,
    labels: () => [...host.querySelectorAll('[role="option"]')].map((el) => el.querySelector("span")?.textContent),
    selected: () => host.querySelector('[role="option"][aria-selected="true"] span')?.textContent ?? null,
    /** A key press on whatever has focus (or `on`). Returns the event, to read `defaultPrevented`. */
    async key(key: string, init: KeyboardEventInit = {}, on: EventTarget = w.document.activeElement ?? input()) {
      const event = new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      await act(() => { on.dispatchEvent(event); });
      return event;
    },
    async type(text: string) {
      const set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value")!.set!;
      await act(() => {
        set.call(input(), text);
        input().dispatchEvent(new w.Event("input", { bubbles: true }));
      });
    },
  };
}

const ROWS: Parameters<typeof mount>[1] = [
  ["a", "Alpha chat", "My agents"],
  ["b", "Beta chat", "My agents"],
  ["c", "Alpha page", "Pages", "Settings"],
];

test("↑/↓ move the highlight and wrap; Enter opens the highlighted row", async (t) => {
  const p = await mount(t, ROWS);
  assert.equal(p.w.document.activeElement, p.input(), "the search box has focus");
  assert.equal(p.selected(), "Alpha chat");

  const down = await p.key("ArrowDown");
  assert.equal(down.defaultPrevented, true, "the caret stays where it is");
  assert.equal(p.selected(), "Beta chat");
  assert.equal(p.input().getAttribute("aria-activedescendant"), p.row("Beta chat").id);
  assert.equal(scrolledTo.at(-1), "Beta chat", "a key press scrolls the row into view");

  await p.key("ArrowDown");
  assert.equal(p.selected(), "Alpha page");
  await p.key("ArrowDown");
  assert.equal(p.selected(), "Alpha chat", "↓ on the last row wraps to the first");
  await p.key("ArrowUp");
  assert.equal(p.selected(), "Alpha page", "↑ on the first row wraps to the last");

  await p.key("Enter");
  assert.deepEqual(p.ran, ["c"]);
  assert.deepEqual(p.closed, [false]);
});

test("typing narrows the rows, takes several words, and puts the highlight back on top", async (t) => {
  const p = await mount(t, ROWS);
  await p.key("ArrowDown");
  assert.equal(p.selected(), "Beta chat");

  await p.type("alpha");
  assert.deepEqual(p.labels(), ["Alpha chat", "Alpha page"]);
  assert.equal(p.selected(), "Alpha chat");

  // "settings" is the row's hint, not part of its name.
  await p.type("alpha settings");
  assert.deepEqual(p.labels(), ["Alpha page"]);
  await p.key("Enter");
  assert.deepEqual(p.ran, ["c"]);
});

test("with no results Enter does nothing", async (t) => {
  const p = await mount(t, ROWS);
  await p.type("zzz");
  assert.deepEqual(p.labels(), []);
  assert.match(p.host.textContent ?? "", /No results for/);
  await p.key("Enter");
  await p.key("ArrowDown");
  assert.deepEqual(p.ran, []);
  assert.deepEqual(p.closed, []);
});

test("Tab stays inside the palette, and the arrows still work from wherever focus is", async (t) => {
  const p = await mount(t, ROWS);
  const inside = () => p.host.contains(p.w.document.activeElement);

  const tab = await p.key("Tab");
  assert.equal(tab.defaultPrevented, true, "the browser must not move focus to the page behind");
  assert.equal(p.w.document.activeElement, p.closeButton());
  // Rows are picked with the arrows: none of them is a Tab stop.
  await p.key("Tab");
  assert.equal(p.w.document.activeElement, p.input());
  await p.key("Tab", { shiftKey: true });
  assert.equal(p.w.document.activeElement, p.closeButton());
  assert.ok(inside());

  // On the close button: the arrows still move the highlight, and Enter is the button's.
  await p.key("ArrowDown");
  assert.equal(p.selected(), "Beta chat");
  const enter = await p.key("Enter");
  assert.equal(enter.defaultPrevented, false);
  assert.deepEqual(p.ran, []);

  await act(() => p.closeButton().click());
  assert.deepEqual(p.closed, [false]);
});

test("keys an input method is using are left to it", async (t) => {
  const p = await mount(t, ROWS);
  // Enter that confirms a conversion: Chrome and Firefox say isComposing, Safari keyCode 229.
  await p.key("Enter", { isComposing: true });
  await p.key("Enter", { keyCode: 229 });
  await p.key("ArrowDown", { isComposing: true });
  const tab = await p.key("Tab", { isComposing: true });
  await p.key("Escape", { isComposing: true });
  assert.deepEqual(p.ran, []);
  assert.deepEqual(p.closed, []);
  assert.equal(p.selected(), "Alpha chat");
  assert.equal(tab.defaultPrevented, false, "Tab picks the input method's suggestion");

  await p.key("Escape");
  assert.deepEqual(p.closed, [false]);
});

test("rows that arrive above the highlight don't move it to another row", async (t) => {
  const p = await mount(t, [ROWS[0]!, ROWS[2]!]);
  await p.key("ArrowDown");
  assert.equal(p.selected(), "Alpha page");

  // The roster lands: a member row appears between the two.
  await p.render([ROWS[0]!, ["m", "Kirk", "Members", "Member"], ROWS[2]!]);
  assert.deepEqual(p.labels(), ["Alpha chat", "Kirk", "Alpha page"]);
  assert.equal(p.selected(), "Alpha page");
  await p.key("Enter");
  assert.deepEqual(p.ran, ["c"]);
});

test("the pointer moves the highlight to its row, and a click opens it", async (t) => {
  const p = await mount(t, ROWS);
  await act(() => { p.row("Beta chat").dispatchEvent(new p.w.MouseEvent("pointermove", { bubbles: true })); });
  assert.equal(p.selected(), "Beta chat");
  await p.key("ArrowDown");
  assert.equal(p.selected(), "Alpha page", "the arrows carry on from the pointer's row");
  await act(() => p.row("Alpha chat").click());
  assert.deepEqual(p.ran, ["a"]);
  assert.deepEqual(p.closed, [false]);
});
