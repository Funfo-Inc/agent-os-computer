import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { serveOfflineWidget, withWidgetHead, type WidgetSnapshot } from "./offline-widget";

const load = createRequire(import.meta.url);

function openExport(snapshot: WidgetSnapshot) {
  const messages: { type: string; id?: string; rows?: unknown[][]; tables?: WidgetSnapshot["feeds"]; error?: string }[] = [];
  const child = { postMessage: (data: typeof messages[number]) => messages.push(data) };
  let receive!: (event: { source: unknown; data: unknown }) => Promise<void>;
  let loaded!: () => void;
  const context = {
    frame: { contentWindow: child, addEventListener: (_: string, fn: typeof loaded) => { loaded = fn; } },
    window: { addEventListener: (_: string, fn: typeof receive) => { receive = fn; } },
    snapshot, init: load("sql.js/dist/sql-asm.js"),
  };
  runInNewContext(`(function(__name){(${serveOfflineWidget.toString()})(frame,snapshot,init)})(fn=>fn)`, context);
  return { messages, loaded, request: (data: unknown, source: unknown = child) => receive({ source, data }) };
}

test("an offline widget can re-filter its captured rows with a new SQL query", async () => {
  const { messages, loaded, request } = openExport({ feeds: [], database: {
    tables: { columns: ["id", "title", "fields"], rows: [["sales", "Sales", "[]"]] },
    rows: { columns: ["id", "table_id", "cells", "created_at"], rows: [
      ["a", "sales", '{"city":"京都","amount":25}', "2025"], ["b", "sales", '{"city":"東京","amount":39}', "2026"],
    ] },
  } });
  loaded();
  assert.equal(messages.at(-1)?.tables?.[0].rows[1].cells.city, "東京");
  const query = (city: string) => `SELECT SUM(json_extract(cells,'$.amount')) FROM rows WHERE json_extract(cells,'$.city')='${city}'`;
  for (const [city, total] of [["東京", 39], ["京都", 25]]) {
    await request({ type: "funfo:embed-query", id: "filter", sql: query(String(city)) });
    assert.equal(messages.at(-1)?.rows?.[0][0], total);
  }
  const count = messages.length;
  await request({ type: "funfo:embed-ready" }, {});
  assert.equal(messages.length, count, "another widget cannot read this snapshot");
});

test("a query snapshot replays only its saved results with the caller’s current correlation id", async () => {
  const { messages, request } = openExport({ feeds: [], queries: [{ sql: "SELECT 1", limit: 200, result: { columns: ["n"], rows: [[1]] } }] });
  await request({ type: "funfo:embed-query", id: "new-id", sql: "SELECT 1" });
  assert.equal(messages.at(-1)?.id, "new-id");
  assert.equal(messages.at(-1)?.rows?.[0][0], 1);
  await request({ type: "funfo:embed-query", id: "other", sql: "SELECT 2" });
  assert.match(messages.at(-1)?.error ?? "", /outside the saved widget snapshot/);
});

test("offline widget policy is inserted before the authored scripts and preserves the document root", () => {
  const source = '<!doctype html>\n<html lang="ja"><head><script>const example="<head>";</script></head></html>';
  assert.equal(withWidgetHead(source, "<meta>"), source.replace("<head><script>", "<head><meta><script>"));
});
