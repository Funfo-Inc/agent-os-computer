"use client";

import * as React from "react";
import { Play } from "lucide-react";

import { TablesIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useT } from "@/lib/i18n";

import { useDbTables, useDbTablesQuery } from "./project-hooks";
import type { DbQueryResult, DbTable } from "./types";

const QUERY_ROW_CAP = 200;

function sampleSql(table: DbTable): string {
  const fields = table.fields
    .slice(0, 3)
    .map((f) => `json_extract(cells, '$.${f.name}') AS "${f.name}"`)
    .join(", ");
  return `SELECT id${fields ? `, ${fields}` : ""}\nFROM rows\nWHERE table_id = '${table.id}'\nLIMIT 50;`;
}

/** Schema helper: the project's tables with their fields. Clicking a table
 * drops a ready-to-run SELECT into the editor; clicking a field inserts its
 * `json_extract` accessor at the cursor. */
function SchemaPanel({
  tables,
  onInsert,
  onInsertQuery,
}: {
  tables: DbTable[];
  onInsert: (snippet: string) => void;
  onInsertQuery: (sql: string) => void;
}): React.ReactElement {
  const t = useT();
  return (
    <div className="flex w-56 shrink-0 flex-col gap-2 rounded-xl border p-3">
      <p className="text-xs font-medium text-muted-foreground">{t("Tables")}</p>
      {tables.length === 0 && <p className="text-xs text-muted-foreground">{t("No tables yet.")}</p>}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2">
          {tables.map((table) => (
            <div key={table.id} className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => onInsertQuery(sampleSql(table))}
                title={t("Insert a query for this table")}
                className="flex items-center gap-1.5 text-left text-sm font-medium hover:underline"
              >
                <TablesIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{table.title}</span>
              </button>
              <p className="truncate pl-5 font-mono text-[11px] text-muted-foreground">{table.id}</p>
              <div className="flex flex-wrap gap-1 pl-5">
                {table.fields.map((field) => (
                  <button
                    key={field.name}
                    type="button"
                    onClick={() => onInsert(`json_extract(cells, '$.${field.name}')`)}
                    title={t("Insert at cursor")}
                    className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {field.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

/** Supabase-style SQL editor over the project's Tables DB: read-only
 * SELECT/WITH queries against the `tables` / `rows` schema (cells are JSON —
 * use `json_extract`). Results render as a plain, accessible DOM table. */
export function ProjectSqlEditor({ projectId }: { projectId: string }): React.ReactElement {
  const t = useT();
  const { tables } = useDbTables(projectId);
  const { runQuery, running } = useDbTablesQuery(projectId);
  const [sql, setSql] = React.useState("");
  const [result, setResult] = React.useState<DbQueryResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setSql((prev) => prev + snippet);
      return;
    }
    const start = el.selectionStart ?? sql.length;
    const end = el.selectionEnd ?? start;
    const next = sql.slice(0, start) + snippet + sql.slice(end);
    setSql(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const run = async () => {
    if (!sql.trim() || running) return;
    setError(null);
    try {
      setResult(await runQuery({ sql }));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : t("Query failed."));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <textarea
          ref={textareaRef}
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void run();
            }
          }}
          rows={6}
          spellCheck={false}
          placeholder={"SELECT id, json_extract(cells, '$.name') AS name\nFROM rows\nWHERE table_id = '…'\nLIMIT 50;"}
          aria-label={t("SQL query")}
          className="w-full resize-y rounded-xl border bg-transparent p-3 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => void run()} disabled={!sql.trim() || running}>
            <Play className="size-4" />
            {running ? t("Running…") : t("Run")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t("Read-only SELECT queries · ⌘/Ctrl+Enter to run")}
          </span>
        </div>

        {error && (
          <pre className="overflow-x-auto rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            {error}
          </pre>
        )}

        {result && (
          <div className="flex min-h-0 flex-col gap-1">
            <p className="text-xs text-muted-foreground">
              {result.rows.length >= QUERY_ROW_CAP
                ? t("Showing the first {count} rows.", { count: result.rows.length })
                : t("{count} rows", { count: result.rows.length })}
            </p>
            <div className="overflow-auto rounded-xl border">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-muted/60 text-left">
                    {result.columns.map((column, i) => (
                      <th key={i} className="whitespace-nowrap border-b px-2.5 py-1.5 font-medium">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, r) => (
                    <tr key={r} className="border-b last:border-b-0 hover:bg-muted/30">
                      {row.map((cell, c) => (
                        <td key={c} className="max-w-72 truncate px-2.5 py-1.5">
                          {cell == null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {result.rows.length === 0 && (
                    <tr>
                      <td
                        colSpan={Math.max(1, result.columns.length)}
                        className="px-2.5 py-3 text-center text-muted-foreground"
                      >
                        {t("No results.")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <SchemaPanel tables={tables} onInsert={insertAtCursor} onInsertQuery={setSql} />
    </div>
  );
}
