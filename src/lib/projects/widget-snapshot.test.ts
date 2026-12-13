import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { widgetSnapshotScript } from "./widget-snapshot";

test("only the viewer can request a snapshot, and the reply contains the rendered document", () => {
  const parent = {};
  const result: unknown[] = [];
  const port = { postMessage: (value: unknown) => result.push(value), close() {} };
  const copy = { outerHTML: "<html><body>¥9,420</body></html>", querySelectorAll: () => [] };
  let receive!: (event: { source: unknown; data: unknown; ports: unknown[] }) => void;
  const context = {
    parent,
    window: { addEventListener: (type: string, handler: typeof receive) => { if (type === "message") receive = handler; } },
    document: { documentElement: { cloneNode: () => copy, querySelectorAll: () => [] } },
  };
  const js = /^<script data-agent-os-snapshot>([\s\S]*)<\/script>$/.exec(widgetSnapshotScript())![1];
  new Script(js).runInNewContext(context);

  const request = { type: "funfo:widget-snapshot" };
  receive({ source: {}, data: request, ports: [port] });
  receive({ source: parent, data: { type: "funfo:embed-data", tables: [{ secret: "unrelated" }] }, ports: [port] });
  receive({ source: parent, data: request, ports: [] });
  assert.deepEqual(result, []);

  receive({ source: parent, data: request, ports: [port] });
  assert.deepEqual(result, [copy.outerHTML]);
});
