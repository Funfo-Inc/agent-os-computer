import assert from "node:assert/strict";
import { test } from "node:test";
import { htmlPageBridge } from "./html-page-bridge";

test("the Page bridge only switches for its parent and keeps controls alive", async () => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM('<section data-sheet="one"><input type="checkbox">Daily checklist</section><section data-sheet="two"><span>Sales totals</span><a href="summary.html">Go to summary</a></section>',
    { runScripts: "outside-only", pretendToBeVisual: true });
  const win = dom.window;
  try {
    const reports: { id: string; text?: string; overflow?: boolean; found?: string; link?: string }[] = [];
    Object.defineProperty(win, "ResizeObserver", { value: class { disconnect() {} observe() {} } });
    Object.defineProperty(win, "postMessage", { value: (data: typeof reports[number]) => reports.push(data) });
    win.eval(htmlPageBridge().split("<script>")[1]!.split("</script>")[0]!);
    const [one, two] = win.document.querySelectorAll("section");
    const box = win.document.querySelector("input")!;
    box.checked = true;
    Object.defineProperty(two, "scrollHeight", { value: 200 });
    const send = (data: object, source: MessageEventSource | null = win.parent) =>
      win.dispatchEvent(new win.MessageEvent("message", { source, data }));
    const show = (id: string) => ({ type: "agent-os:show-sheet", id });
    send(show("one"), null);
    assert.equal(two!.hidden, false);
    send(show("one"));
    assert.equal(two!.hidden, true);
    send({ type: "agent-os:find-sheet", query: "sales" });
    assert.equal(reports.at(-1)?.found, "two");
    send(show("two"));
    send(show("missing"));
    assert.equal(one!.hidden, true);
    assert.equal(two!.hidden, false);
    win.document.querySelector("a")!.click();
    assert.equal(reports.at(-1)?.link, "summary.html");
    win.getSelection()!.selectAllChildren(two!.firstChild!);
    win.document.dispatchEvent(new win.Event("selectionchange"));
    assert.equal(reports.at(-1)?.text, "Sales totals");
    await new Promise<void>(resolve => win.requestAnimationFrame(() => resolve()));
    assert.ok(reports.some(event => event.id === "two" && event.overflow));
    send(show("one"));
    assert.equal(box.checked, true);
    assert.equal(one!.hidden, false);
  } finally { win.close(); }
});
