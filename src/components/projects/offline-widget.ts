// The data host shipped inside a widget download. Each widget has its own
// opaque-origin iframe and its own snapshot, including inside a downloaded Page.
import type { DbQueryResult } from "./types";
import type { HtmlEmbedTableData } from "./page-embeds";

export type WidgetSnapshot = {
  feeds: HtmlEmbedTableData[];
  database?: { tables: DbQueryResult; rows: DbQueryResult };
  queries?: { sql: string; limit: number; result: DbQueryResult }[];
};

type Statement = {
  run(values: unknown[]): void; step(): boolean; get(): unknown[];
  getColumnNames(): string[]; free(): void;
};
type Database = { run(sql: string): void; prepare(sql: string): Statement };
type SqlModule = { Database: new () => Database };

// This function travels as source. It keeps no URL, credential or reference
// to the app. SQL operates on the Table snapshots in this file.
export function serveOfflineWidget(frame: HTMLIFrameElement, snapshot: WidgetSnapshot, initSql?: () => Promise<SqlModule>) {
  const send = (message: unknown) => frame.contentWindow?.postMessage(message, "*");
  // A SQL-backed export stores the rows once. Reproduce the live feed's
  // first 500 rows per Table from that same snapshot for mixed-mode widgets.
  const feeds = [...snapshot.feeds];
  if (snapshot.database) {
    const { tables, rows } = snapshot.database;
    const record = (columns: string[], values: unknown[]) => Object.fromEntries(columns.map((col, i) => [col, values[i]]));
    for (const values of tables.rows) {
      const table = record(tables.columns, values);
      feeds.push({ id: String(table.id), title: String(table.title), fields: JSON.parse(String(table.fields)), rows: [] });
    }
    const byId = new Map(feeds.map((feed) => [feed.id, feed]));
    for (const values of rows.rows) {
      const row = record(rows.columns, values);
      const feed = byId.get(String(row.table_id));
      if (feed && feed.rows.length < 500) {
        delete row.table_id;
        delete row.body;
        feed.rows.push({ ...row, id: String(row.id), cells: JSON.parse(String(row.cells)) });
      }
    }
  }
  const push = () => {
    if (feeds.length) send({ type: "funfo:embed-data", tables: feeds });
  };
  let database: Promise<Database> | undefined;
  function openDatabase() {
    return initSql!().then(({ Database }) => {
      const db = new Database();
      for (const [name, data] of Object.entries(snapshot.database!)) {
        const columns = data.columns.map((column) => '"' + column.replaceAll('"', '""') + '" TEXT');
        db.run("CREATE TABLE " + name + "(" + columns.join(",") + ")");
        const insert = db.prepare("INSERT INTO " + name + " VALUES (" + columns.map(() => "?").join(",") + ")");
        try { for (const row of data.rows) insert.run(row); }
        finally { insert.free(); }
      }
      db.run("CREATE INDEX rows_by_table ON rows(table_id, created_at)");
      db.run("PRAGMA query_only = ON");
      return db;
    });
  }
  window.addEventListener("message", async ({ source, data }) => {
    if (source !== frame.contentWindow || !data) return;
    if (data.type === "funfo:embed-ready") { push(); return; }
    if (data.type !== "funfo:embed-query" || typeof data.sql !== "string" || typeof data.id !== "string") return;
    const reply = { type: "funfo:embed-result", id: data.id };
    try {
      const limit = Math.min(Number.isInteger(data.limit) && data.limit > 0 ? data.limit : 200, 200);
      const saved = snapshot.queries?.find((q) => q.sql === data.sql && q.limit >= limit);
      if (saved) { send({ ...reply, columns: saved.result.columns, rows: saved.result.rows.slice(0, limit) }); return; }
      if (!snapshot.database || !initSql) throw Error("This query needs data outside the saved widget snapshot.");
      if (data.sql.length > 8000 || !/^\s*(select|with)\b/i.test(data.sql)) throw Error("Only SELECT queries are supported.");
      const db = await (database ??= openDatabase());
      const statement = db.prepare(data.sql);
      try {
        const rows = [];
        while (rows.length < limit && statement.step()) rows.push(statement.get());
        send({ ...reply, columns: statement.getColumnNames(), rows });
      } finally { statement.free(); }
    } catch (error) {
      send({ ...reply, error: error instanceof Error ? error.message : String(error) });
    }
  });
  frame.addEventListener("load", push);
}

export const OFFLINE_WIDGET_POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'">`;

export function withWidgetHead(html: string, markup: string): string {
  // Only match a real opening head at the start of a document. A string
  // inside an author's script must never receive injected markup.
  const prefix = /^(?:\s|<!doctype[^>]*>|<!--[\s\S]*?-->|<html\b[^>]*>)*(?:<head\b[^>]*>)?/i.exec(html)![0];
  return html.slice(0, prefix.length) + markup + html.slice(prefix.length);
}

export function interactiveWidgetHtml(source: string, title: string, snapshot: WidgetSnapshot, engine = ""): string {
  const doc = document.implementation.createHTMLDocument(title);
  doc.head.insertAdjacentHTML("afterbegin", '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">');
  const style = doc.createElement("style");
  style.textContent = "html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}";
  doc.head.append(style);
  const frame = doc.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.title = title;
  // Attach the host listener before starting the widget, including widgets
  // that ask for data synchronously during parsing.
  const appendScript = (text: string, type = "text/javascript") => {
    const el = doc.createElement("script");
    el.type = type;
    el.textContent = text;
    doc.body.append(el);
  };
  doc.body.append(frame);
  if (engine) appendScript(engine.replace(/<\/script/gi, "<\\/script"));
  const json = JSON.stringify({ source, snapshot }).replace(/</g, "\\u003c");
  appendScript(json, "application/json");
  appendScript(`(function(__name){
    const frame=document.querySelector("iframe");
    const {source,snapshot}=JSON.parse(document.querySelector('script[type="application/json"]').textContent);
    (${serveOfflineWidget.toString()})(frame,snapshot,typeof initSqlJs==="function"?initSqlJs:undefined);
    frame.srcdoc=source;
  })(function(fn){return fn});`);
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}
