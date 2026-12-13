import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";

const assets = resolve("apps/mastra-runtime/default-skills/project-authoring/assets");
const asset = (name: string) => readFileSync(resolve(assets, name), "utf8");

// Exercise the shipped templates and their offline behavior, with no user HTML.
async function open(t: TestContext, html: string) {
  const dom = new JSDOM(`<!doctype html><html><head><script>${asset("page-ui.js")}</script></head><body>${html}</body></html>`,
    { runScripts: "dangerously", pretendToBeVisual: true });
  const win = dom.window;
  const errors: string[] = [];
  win.addEventListener("error", e => errors.push(e.message));
  t.after(() => { win.close(); assert.deepEqual(errors, []); });
  await new Promise<void>(done => win.addEventListener("load", () => done()));
  function find(selector: string) {
    const el = win.document.querySelector<HTMLElement>(selector);
    assert.ok(el, selector);
    return el;
  }
  return { win, find, click: (selector: string) => find(selector).click() };
}

test("two instances on one Page do not share checklist, calendar or timer state", async t => {
  const html = `<article data-checklist><output></output><label><input type="checkbox">Review</label></article>
   <div data-calendar="range" data-start="2024-02-28" data-end="2024-03-01"></div><div data-timer="90"></div>`;
  const { click, find } = await open(t, ["one","two"].map(id => `<section class="pui" data-sheet="${id}">${html}</section>`).join(""));
  click("[data-checklist] input");
  assert.equal(find("[data-checklist] output").textContent, "1 / 1");
  assert.equal(find("[data-sheet=two] [data-checklist] output").textContent, "0 / 1");
  assert.equal(find(".duration").textContent, "3 days");
  click("[data-calendar] .seg button");
  click('[data-day="19782"]'); // Feb 29, 2024
  assert.equal(find(".date-result output").textContent, "Feb 29, 2024");
  assert.equal(find("[data-sheet=two] .duration").textContent, "3 days");
  click("[data-timer] button");
  assert.equal(find("[data-timer] button").textContent, "Pause");
  assert.equal(find("[data-sheet=two] [data-timer] button").textContent, "Start");
});

test("code copies raw text, with an exact selection fallback when clipboard access is denied", async t => {
  const { win, find, click } = await open(t, asset("launch.html"));
  const raw = find("code").textContent;
  let copied = "";
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: {
    writeText: async (text: string) => { copied = text; },
  } });
  click(".snippet .primary");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(copied, "utm_campaign=sora_launch");
  assert.equal(copied, raw);
  Object.defineProperty(win.navigator, "clipboard", { value: undefined });
  click(".snippet .primary");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(win.getSelection()?.toString(), raw);
  assert.match(find(".manual").textContent!, /Ctrl/);
});

test("charts accept only parent pushes, handle partial and missing data, and escape labels", async t => {
  const { win, find, click } = await open(t, asset("dashboard.html"));
  const send = (rows: unknown[], source: MessageEventSource | null = win.parent) =>
    win.dispatchEvent(new win.MessageEvent("message", { source, data: { type: "funfo:embed-data",
      tables: [{ id: "daily-results", title: "Daily", rows }] } }));
  const row = { cells: { day: "<img src=x>", revenue: 0 } };
  send([row], null);
  assert.match(find("[data-chart] small").textContent!, /Waiting/);
  send([row, { cells: { day: "Tue", revenue: 90 } }]);
  assert.equal(find("[data-chart] output").textContent, "90 USD");
  assert.equal(find("[data-plot] button").textContent, "<img src=x>");
  assert.equal(win.document.querySelector("img"), null);
  click("[data-plot] button");
  send([row, { cells: { day: "Tue", revenue: 90 } }]);
  assert.equal(find("[data-plot] button").getAttribute("aria-pressed"), "true");
  assert.equal(find("[data-chart] output").textContent, "<img src=x> · 0 USD");
  click("[data-chart] .seg button:last-child");
  assert.equal(win.document.querySelector("[data-plot] svg"), null);
  send(Array(500).fill(row));
  assert.match(find("[data-chart] small").textContent!, /Partial/);
  send([]);
  assert.equal(find("[data-plot]").hidden, true);
  assert.match(find("[data-chart] small").textContent!, /No data/);
  assert.match(find('[data-chart="donut"] small').textContent!, /unavailable/);
});

test("report and workshop keep sorting, paging, forecasts, tabs and ad edits local", async t => {
  const { win, find, click } = await open(t, asset("report.html") + asset("workshop.html"));
  click("[data-next]");
  assert.equal(find("[data-table-tools] output").textContent, "4–6 / 6");
  click("th:last-child button");
  assert.equal(find("tbody td").textContent, "Creator stories");
  const search = find("input[type=search]") as HTMLInputElement;
  search.value = "brand";
  search.dispatchEvent(new win.Event("input"));
  assert.equal(find("[data-table-tools] output").textContent, "1–1 / 1");
  click("[data-budget] button:last-child");
  assert.equal(find("[data-budget] output").textContent, "$132,680");
  click("[data-tab=notes]");
  assert.equal(find("[data-panel=notes]").hidden, false);
  click('[value="Learn more"]');
  assert.equal(find("[data-creative] .badge").textContent, "Learn more");
});
