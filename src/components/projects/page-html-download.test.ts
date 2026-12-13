import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { makePageHtmlFile } from "./page-html-download";

test("a downloaded Page runs its widget offline and embeds only the subscribed Table", async (t) => {
  const dom = new JSDOM('<article><div data-export-widget="0"></div><div data-export-widget="1"></div></article>', { url: "https://app.example/team/projects/p/pages/report.md" });
  t.after(() => dom.window.close());
  const { document, DOMParser, location } = dom.window;
  Object.assign(globalThis, { document, DOMParser, location });
  t.after(() => { Reflect.deleteProperty(globalThis, "document"); Reflect.deleteProperty(globalThis, "DOMParser"); Reflect.deleteProperty(globalThis, "location"); });
  const picker = '<select><option>FY5</option><option>FY6</option></select><output></output><script>document.querySelector("select").onchange=e=>document.querySelector("output").textContent=e.target.value</script>';
  const chart = '<output></output><script>onmessage = e => { if(e.data.type === "funfo:embed-data") document.querySelector("output").textContent=e.data.tables[0].rows[0].cells.name }</script>';
  const unsafeText = '</script><b>Figure</b>';
  const fetchApi = async (path: RequestInfo | URL) => {
    switch (path) {
      case "/api/projects/p/assets/assets/picker.html": return new Response(picker, { headers: { "content-type": "text/html" } });
      case "/api/projects/p/assets/assets/chart.html": return new Response(chart, { headers: { "content-type": "text/html" } });
      case "/api/projects/p/tables/sales": return Response.json({ table: { title: "Sales", fields: [] } });
      case "/api/projects/p/tables/sales/rows?limit=500&offset=0": return Response.json({ rows: [{ id: "r1", cells: { name: unsafeText } }] });
      default: assert.fail("Unexpected data read: " + path);
    }
  };
  const file = await makePageHtmlFile(document.querySelector("article")!, "Report", "p", "team", [
    { kind: "html", path: "assets/picker.html", label: "Year", height: 480, theme: null, tables: [], line: 0 },
    { kind: "html", path: "assets/chart.html", label: "Sales", height: null, theme: null, tables: ["sales"], line: 1 },
  ], fetchApi, new AbortController().signal);
  const output = new JSDOM(await file.text());
  t.after(() => output.window.close());
  const frames = output.window.document.querySelectorAll("iframe");
  assert.equal(frames.length, 2);
  assert.equal(frames[0].height, "480");
  for (const frame of frames) {
    assert.equal(frame.getAttribute("sandbox"), "allow-scripts");
    assert.equal(frame.hasAttribute("src"), false);
  }

  const widget = new JSDOM(frames[0].srcdoc, {
    runScripts: "dangerously", url: "file:///report.html",
    beforeParse(win) { Object.defineProperty(win, "matchMedia", { value: () => ({ matches: false }), writable: true }); },
  });
  t.after(() => widget.window.close());
  const select = widget.window.document.querySelector("select")!;
  select.value = "FY6";
  select.dispatchEvent(new widget.window.Event("change"));
  assert.equal(widget.window.document.querySelector("output")!.textContent, "FY6");

  const host = new JSDOM(frames[1].srcdoc);
  t.after(() => host.window.close());
  const state = JSON.parse(host.window.document.querySelector('script[type="application/json"]')!.textContent!);
  assert.equal(host.window.document.querySelector("b"), null);
  assert.equal(state.snapshot.feeds[0].rows[0].cells.name, unsafeText);
  assert.ok(state.source.includes("funfo:embed-data"));
});
