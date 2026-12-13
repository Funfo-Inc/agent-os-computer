import catalog from "./catalog.json";
import type { FigureKind, FigureNode } from "./parse-figure";

export type FigureOptions = Record<string, string | number | boolean>;
const text = (node: FigureNode): string => node.value ?? (node.children ?? []).map(text).join("");
const scalarRanges: Record<string, [number, number]> = {
  year: [1900, 2200], month: [1, 12], today: [1, 31], weekStartsOn: [0, 1],
  ticks: [1, 100], columns: [1, 60], cells: [1, 400], height: [2, 20], progress: [0, 1], max: [0.01, 1e12],
};

/** One optional JSON line before the Markdown body. This is data, never JSX. */
export function parseFigureOptions(kind: FigureKind, source: string): { options: FigureOptions; markdown: string } | null {
  const lines = source.split(/\r?\n/);
  // Optional # title and blank lines may precede @props.
  const at = lines.findIndex(line => line.trim() && !/^# /.test(line));
  const options: FigureOptions = {};
  if (at >= 0 && lines[at].startsWith("@props ")) {
    let raw: unknown;
    try { raw = JSON.parse(lines[at].slice(7)); } catch { return null; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const allowed: Partial<Record<string, string>> = catalog.find(entry => entry.kind === kind)!.options;
    for (const [key, value] of Object.entries(raw)) {
      const type = Object.hasOwn(allowed, key) ? allowed[key] : undefined;
      if (!type || !["string", "number", "boolean"].includes(typeof value)) return null;
      if (typeof value === "string" && value.length > 1000) return null;
      if (type === "number" || type === "0 | 1") {
        const range = scalarRanges[key] ?? [-1e12, 1e12];
        if (typeof value !== "number" || !Number.isFinite(value) || value < range[0] || value > range[1]) return null;
        if (["year", "month", "today", "weekStartsOn", "ticks", "columns", "cells", "height"].includes(key) && !Number.isInteger(value)) return null;
      } else if (type === "boolean") {
        if (typeof value !== "boolean") return null;
      } else if (type.startsWith('"')) {
        const values = [...type.matchAll(/"([^"]+)"/g)].map(match => match[1]);
        if (typeof value !== "string" || !values.includes(value)) return null;
      } else if (typeof value !== "string" && !(key === "caption" && value === false)) return null;
      options[key] = value as string | number | boolean;
    }
    lines.splice(at, 1);
  }
  return { options, markdown: lines.join("\n") };
}

const allowedNodes = new Set(["paragraph", "heading", "text", "strong", "emphasis", "delete", "inlineCode", "link", "break", "list", "listItem", "table", "tableRow", "tableCell", "code", "blockquote", "thematicBreak"]);
function safeTree(body: FigureNode[]): boolean {
  let nodes = 0, rows = 0;
  function visit(node: FigureNode, depth: number): boolean {
    if (++nodes > 2500 || depth > 12 || !allowedNodes.has(node.type)) return false;
    if (["tableRow", "listItem"].includes(node.type) && ++rows > 100) return false;
    if (node.type === "tableRow" && (node.children?.length ?? 0) > 8) return false;
    return !node.children || node.children.every(child => visit(child, depth + 1));
  }
  return body.every(node => visit(node, 0));
}
const listKinds = new Set(["steps", "changelog", "chat", "keys", "timeline", "tree", "gantt", "stat", "spec", "diff", "rank", "funnel", "slope", "bullet", "waterfall", "stack", "cells", "bars"]);
const tableKinds = new Set(["sheet", "matrix", "invoice", "heatmap"]);
const numeric = "[+-]?(?:\\d[\\d,]*)(?:\\.\\d+)?";
const finite = (value: string) => Number.isFinite(Number(value.replaceAll(",", ""))) && Math.abs(Number(value.replaceAll(",", ""))) <= 1e12;
const instant = (value: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));

export function validCatalogBody(kind: FigureKind, body: FigureNode[], options: FigureOptions): boolean {
  if (!safeTree(body)) return false;
  const lists = body.filter(node => node.type === "list");
  const items = lists.flatMap(node => node.children ?? []);
  const rows = items.map(text);
  const tables = body.filter(node => node.type === "table");
  if (listKinds.has(kind) && !items.length) return false;
  if (tableKinds.has(kind) && !tables.length) return false;
  if (!tables.every(table => {
    const count = table.children?.[0]?.children?.length ?? 0;
    return count >= 2 && count <= 8 && (table.children?.length ?? 0) >= 2 && table.children!.every(row => row.children?.length === count);
  })) return false;
  if (kind === "steps" && !lists[0].ordered) return false;
  if (["board", "faq"].includes(kind) && !body.some(node => node.type === "heading" && node.depth === 3)) return false;
  if (kind === "board" && !items.length) return false;
  if (["annotate", "env", "terminal"].includes(kind) && !body.some(node => node.type === "code")) return false;
  if (kind === "annotate" && !lists.some(node => node.ordered)) return false;
  if (kind === "changelog" && !options.version) return false;
  if (kind === "endpoint" && !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\//.test(text(body[0])) && !(options.method && options.path)) return false;
  if (kind === "calendar") {
    if (typeof options.year !== "number" || typeof options.month !== "number") return false;
    const days = new Date(Date.UTC(options.year, options.month, 0)).getUTCDate();
    if (typeof options.today === "number" && options.today > days) return false;
    if (!rows.every(row => { const match = /^(\d{1,2}):/.exec(row); return match && Number(match[1]) >= 1 && Number(match[1]) <= days; })) return false;
  }
  if (kind === "timer" || kind === "countdown") {
    const value = options[kind === "timer" ? "at" : "to"] ?? (body[0] ? text(body[0]).split(/\s+—\s+/)[0] : "");
    if (!(kind === "timer" && options.kind === "clock") && (typeof value !== "string" || !instant(value))) return false;
  }
  // Upstream supports run-length notation; bound the expansion before it allocates.
  if (["activity", "uptime", "spark", "plot", "bars", "cells", "kpi"].includes(kind)) {
    let count = 0;
    for (const token of body.map(text).join(" ").split(/\s+/)) {
      const run = /[*×](\d+)$/.exec(token);
      count += run ? Number(run[1]) : 1;
      if (count > 400) return false;
    }
  }
  if (kind === "activity") {
    const dates = rows.map(row => /^(\d{4}-\d{2}-\d{2}):/.exec(row)?.[1]);
    if (!dates.length || dates.some(date => !date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) return false;
    const times = dates.map(date => Date.parse(date!));
    if (!rows.every(row => /^\d{4}-\d{2}-\d{2}:\s*\d+(?:\*\d+)?(?:\s+\d+(?:\*\d+)?)*$/.test(row))) return false;
    const ends = rows.map((row, i) => {
      const length = row.slice(11).trim().split(/\s+/).reduce((sum, token) => sum + Number(token.split("*")[1] ?? 1), 0);
      return times[i] + (length - 1) * 86400000;
    });
    if (Math.max(...ends) - Math.min(...times) >= 366 * 86400000) return false;
  }
  if (kind === "uptime" && !body.map(text).join(" ").trim().split(/\s+/).every(token => /^(ok|down|degraded|empty)(?:\*\d+)?$/.test(token))) return false;
  if (["meter", "waffle"].includes(kind)) {
    const value = /^(\d+(?:\.\d+)?)%(?:\s+—\s+.*)?$/.exec(text(body[0]));
    if (!value || Number(value[1]) > 100) return false;
  }
  if (["rank", "funnel"].includes(kind) && !rows.every(row => { const m = new RegExp(`^(${numeric})\\s+\\S`).exec(row); return m && finite(m[1]) && Number(m[1].replaceAll(",", "")) >= 0; })) return false;
  if (kind === "slope" && !rows.every(row => new RegExp(`^.+:\\s*${numeric}\\s*→\\s*${numeric}$`).test(row))) return false;
  if (kind === "bullet" && !rows.every(row => { const m = new RegExp(`^.+:\\s*(${numeric})\\s*/\\s*(${numeric})$`).exec(row); return m && finite(m[1]) && finite(m[2]) && Number(m[1]) >= 0 && Number(m[2]) > 0; })) return false;
  if (kind === "gantt" && !rows.every(row => {
    const m = /^.+:\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?$/.exec(row);
    return m && Number(m[1]) <= Number(m[2]) && Number(m[2]) <= 1 && Number(m[3] ?? 0) <= 1;
  })) return false;
  if (["matrix", "heatmap"].includes(kind) && !tables.every(table => table.children!.slice(1).every(row => row.children!.slice(1).every(cell => new RegExp(`^${numeric}$`).test(text(cell)) && finite(text(cell)))))) return false;
  const numberSeries = (value: string) => value.trim().split(/[\s,]+/).every(token => {
    const match = /^([+-]?\d+(?:\.\d+)?)(?:[*×](\d+))?$/.exec(token);
    return match && finite(match[1]) && (!match[2] || Number(match[2]) <= 400);
  });
  const afterColon = (row: string) => row.slice(row.indexOf(":") + 1).trim();
  if (kind === "plot" || kind === "spark") {
    if (rows.length ? !rows.every(row => new RegExp(`^(?:.+:\\s*)?${numeric}$`).test(row)) : !numberSeries(text(body[0]).split(/\s+—\s+/)[0])) return false;
  }
  if (kind === "kpi" && (body.length < 2 || !numberSeries(text(body[1])))) return false;
  if (kind === "bars" && (rows.length !== 2 || !rows.every(row => row.includes(":") && numberSeries(afterColon(row))))) return false;
  if (kind === "cells" && !rows.every(row => row.includes(":") && afterColon(row).split("/").every(numberSeries))) return false;
  if (kind === "waterfall" && !rows.every(row => new RegExp(`^.+:\\s*${numeric}$`).test(row))) return false;
  if (kind === "stack" && !rows.every(row => row.includes(":") && afterColon(row).split(/,\s*/).every(segment => /^\d+(?:\.\d+)?\s+\S+$/.test(segment)))) return false;
  return true;
}
