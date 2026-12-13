import { embedThemeScript, type EmbedScheme } from "@/lib/projects/embed-theme";
import { downloadWidgetView } from "@/lib/projects/widget-snapshot";
import { downloadHtmlBlob } from "./download-html-blob";
import { interactiveWidgetHtml, OFFLINE_WIDGET_POLICY, withWidgetHead, type WidgetSnapshot } from "./offline-widget";
import { HTML_EMBED_DATA_MESSAGE, HTML_EMBED_QUERY_MESSAGE, referencedAppTables, sanitizeEmbedTableIds, type HtmlEmbedTableData } from "./page-embeds";
import { DB_ROWS_PAGE_SIZE } from "./project-hooks";
import { projectAssetApiPath } from "./project-paths";
import { bundleWidgetAssets, type WidgetFetch } from "./widget-export-assets";
import { captureWidgetStartup } from "./widget-export-capture";
import type { DbQueryResult, DbRow, DbTable } from "./types";

type ExportWidget = {
  projectId: string; path: string; title: string;
  /** Omitted for the gallery's standalone viewer. A Page always specifies its subscriptions. */
  tables?: string[];
  theme?: EmbedScheme;
  currentFrame?: Window;
  usedBridge?: boolean;
};

async function readSqlEngine(signal: AbortSignal) {
  // The same bundler asset-URL convention as the map worker. The asm build
  // is a single JS file, so a saved file needs no WASM fetch or web server.
  const res = await fetch(new URL("sql.js/dist/sql-asm.js", import.meta.url), { signal });
  if (!res.ok) throw Error("Offline SQL engine unavailable");
  return SQL_JS_LICENSE + "\n" + await res.text();
}

export async function prepareWidgetExport(widget: ExportWidget, fetchApi: WidgetFetch, signal: AbortSignal) {
  const { projectId, path, title } = widget;
  const res = await fetchApi(projectAssetApiPath(projectId, path), { cache: "no-cache", signal });
  if (!res.ok || !res.headers.get("content-type")?.startsWith("text/html")) throw Error("Widget unavailable");
  const { html, scripts } = await bundleWidgetAssets(await res.text(), projectId, path, fetchApi, signal);
  const usesSql = scripts.includes(HTML_EMBED_QUERY_MESSAGE);
  const listens = widget.usedBridge || scripts.includes(HTML_EMBED_DATA_MESSAGE) ||
    /\bonmessage\s*=|addEventListener\s*\(\s*["'`]message["'`]/i.test(scripts);
  const source = withWidgetHead(html, OFFLINE_WIDGET_POLICY + (widget.theme ? embedThemeScript(widget.theme) : ""));
  if (!usesSql && !listens && !widget.tables?.length) return { standalone: widget.theme ? source : html, embedded: source };

  const base = "/api/projects/" + encodeURIComponent(projectId);
  async function read<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetchApi(url, { ...init, signal, cache: "no-cache" });
    if (!response.ok) throw Error("Widget data unavailable");
    return response.json();
  }
  const query = (sql: string, limit: number) => read<DbQueryResult>(base + "/tables-query", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql, limit }),
  });
  let ids = sanitizeEmbedTableIds(widget.tables ?? []);
  let fallback: string[] = [];
  if (!ids.length && (usesSql || widget.tables === undefined)) {
    const { tables } = await read<{ tables: DbTable[] }>(base + "/tables");
    const available = tables.map((table) => table.id);
    ids = referencedAppTables(scripts, available);
    if (!ids.length && widget.tables === undefined && listens && !usesSql) fallback = sanitizeEmbedTableIds(available);
  }

  // A standalone widget that reads unnamed fallback Tables has no declared
  // dataset to ship. Keep the toolbar's displayed snapshot in that case.
  if (fallback.length && widget.currentFrame) {
    const frozen = await (await downloadWidgetView(widget.currentFrame, title)).text();
    return { standalone: frozen, embedded: frozen };
  }
  const feed = async (id: string): Promise<HtmlEmbedTableData> => {
    const url = base + "/tables/" + encodeURIComponent(id);
    const [{ table }, { rows }] = await Promise.all([
      read<{ table: DbTable }>(url), read<{ rows: DbRow[] }>(url + "/rows?limit=" + DB_ROWS_PAGE_SIZE + "&offset=0"),
    ]);
    return { id, title: table.title, fields: table.fields, rows };
  };
  const snapshot: WidgetSnapshot = { feeds: [] };
  let engine = "";
  if (usesSql && ids.length) {
    // Only these Tables enter the file. The query bridge normally returns at
    // most 200 rows per request, including when a table is larger than the
    // 500-row push. A stable order keeps the pages contiguous.
    const scope = ids.map((id) => "'" + id.replaceAll("'", "''") + "'").join(",");
    const definitions = await query("SELECT * FROM tables WHERE id IN (" + scope + ") ORDER BY id", 200);
    const select = "SELECT * FROM rows WHERE table_id IN (" + scope + ") ORDER BY table_id, created_at, id";
    const rows = await query(select + " LIMIT 200", 200);
    for (let count = rows.rows.length; count === 200;) {
      const next = await query(select + " LIMIT 200 OFFSET " + rows.rows.length, 200);
      rows.rows.push(...next.rows);
      count = next.rows.length;
    }
    snapshot.database = { tables: definitions, rows };
    engine = await readSqlEngine(signal);
  } else {
    snapshot.feeds = await Promise.all((fallback.length ? fallback : ids).map(feed));
    if (usesSql || fallback.length) {
      const { queries, frozen } = await captureWidgetStartup(source, snapshot.feeds, query, signal, Boolean(fallback.length), title);
      if (frozen) return { standalone: frozen, embedded: frozen };
      snapshot.queries = queries;
    }
  }
  const portable = interactiveWidgetHtml(source, title, snapshot, engine);
  return { standalone: portable, embedded: portable };
}

export async function saveWidgetExport(widget: ExportWidget, fetchApi: WidgetFetch, signal: AbortSignal) {
  const { standalone } = await prepareWidgetExport(widget, fetchApi, signal);
  signal.throwIfAborted();
  downloadHtmlBlob(new Blob([standalone], { type: "text/html;charset=utf-8" }), widget.path.split("/").pop() || "widget.html");
}

// Included in copies of the SQL engine distributed inside downloads.
const SQL_JS_LICENSE = `/*
Copyright (c) 2017 sql.js authors (see AUTHORS)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/`;
