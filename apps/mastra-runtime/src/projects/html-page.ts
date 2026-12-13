import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { appSearchText } from "./search-preview.js";
import { pageAccent, pageUiHead } from "./page-ui.js";

// Only the pages/ namespace has the Page lifecycle. Existing assets/*.html
// remain arbitrary documents and can still be embedded or opened directly.
export function isHtmlPage(path: string): boolean {
  return path.length <= 400 && !path.includes("\0") && path.startsWith("pages/") && /\.html?$/i.test(path) && !path.includes("\\") &&
    path.split("/").every((segment) => segment.length > 0 && !segment.startsWith("."));
}

export function isPageFile(path: string): boolean {
  return path.toLowerCase().endsWith(".md") || isHtmlPage(path);
}

export type HtmlSheet = { id: string; orientation: "portrait" | "landscape"; title: string };
type Props = Record<string, unknown>;
type Range = [start: number, end: number];
const SHEET_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const META = '<script type="application/json" id="agent-os-page">';
const PAPER = `body{margin:0;background:#edeff2;font:16px/1.55 system-ui,sans-serif;color:#202124}
section[data-sheet]{box-sizing:border-box;background:white;margin:0 auto 16px;position:relative;
width:210mm;height:297mm;padding:18mm;break-after:page;overflow:auto;page:portrait}
section[data-sheet][data-orientation="landscape"]{width:297mm;height:210mm;page:landscape}
@page portrait{size:A4 portrait;margin:0}@page landscape{size:A4 landscape;margin:0}
@media print{section[data-sheet]{margin:0;break-inside:avoid}section[data-sheet]:last-of-type{break-after:auto}}`;

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(text: string): string {
  return escapeText(text).replace(/"/g, "&quot;");
}

function attr(node: Html.Element, name: string) {
  return node.attrs.find(a => a.name === name)?.value;
}

/** The author supplies a fragment. Only the wrapper is generated. Keep source
 * offsets to preserve all other sheets, including scripts and whitespace. */
function inspect(raw: string, validate = false) {
  const doc = parse(raw, { sourceCodeLocationInfo: true });
  const sheets: (HtmlSheet & { start: number; end: number; textStart: number; textEnd: number })[] = [];
  const links: string[] = [];
  const ids = new Set<string>();
  let props: Props = {};
  let source = raw;
  let documentTitle = "";
  let usesPageUi = false;
  let bodyStart = 0;
  // Where each part sits in the file, so an edit can change one and keep the rest.
  // (Cast, not annotated: these are set inside `visit`, which TypeScript
  // does not follow, so an annotated `null` would stay `null` to it.)
  let bodyRange = null as Range | null;
  let titleRange = null as Range | null;
  let metaRange = null as Range | null;
  let headStart = null as number | null;
  function visit(node: Html.Node, inBody = false, direct = false) {
    if ("tagName" in node) {
      const tag = node.tagName;
      const loc = node.sourceCodeLocation;
      if (tag === "body") {
        bodyStart = loc?.startTag?.endOffset ?? 0;
        if (loc?.startTag && loc.endTag) {
          source = raw.slice(bodyStart, loc.endTag.startOffset);
          bodyRange = [bodyStart, loc.endTag.startOffset];
        }
        for (const child of node.childNodes) visit(child, true, true);
        return;
      }
      if (tag === "head" && loc?.startTag) headStart = loc.startTag.endOffset;
      if (tag === "title" && !inBody) {
        documentTitle = node.childNodes.map(c => "value" in c ? c.value : "").join("");
        if (loc?.startTag && loc.endTag) titleRange = [loc.startTag.endOffset, loc.endTag.startOffset];
      }
      if (tag === "script" && !inBody && attr(node, "id") === "agent-os-page") {
        const child = node.childNodes[0];
        if (loc?.startTag && loc.endTag) metaRange = [loc.startTag.endOffset, loc.endTag.startOffset];
        try {
          const data = JSON.parse(child && "value" in child ? child.value : "");
          if (data && typeof data === "object" && !Array.isArray(data)) props = data;
        } catch { /* A hand-authored file still has readable text. */ }
      }
      const id = attr(node, "data-sheet");
      if (id !== undefined && inBody) {
        const orientation = attr(node, "data-orientation") ?? "portrait";
        if (!direct || tag !== "section" || !loc?.endTag || !SHEET_ID.test(id) || ids.has(id.toLowerCase()) ||
            (orientation !== "portrait" && orientation !== "landscape")) {
          if (validate) throw new Error("Each sheet needs a closed top-level <section data-sheet=\"stable-id\" data-orientation=\"portrait|landscape\"> with a unique ID of 1–80 letters, digits, _ or -.");
        } else {
          ids.add(id.toLowerCase());
          if (attr(node, "class")?.split(/\s+/).includes("pui")) usesPageUi = true;
          sheets.push({ id, orientation, title: (attr(node, "aria-label") || id).slice(0, 160),
            textStart: loc.startOffset - bodyStart, textEnd: loc.endOffset - bodyStart,
            start: loc.startTag!.endOffset - bodyStart, end: loc.endTag.startOffset - bodyStart });
        }
      } else if (validate && direct && tag !== "script" && tag !== "style") {
        throw new Error("Put all Page content inside top-level <section data-sheet=\"stable-id\"> elements.");
      }
      if (tag === "a" && inBody) {
        const href = attr(node, "href");
        if (href) links.push(href);
      }
    } else if (validate && direct && "value" in node && node.value.trim()) {
      throw new Error("Text must be inside a sheet.");
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child, inBody);
  }
  visit(doc);
  if (validate && !sheets.length) throw new Error('Give the HTML body at least one <section data-sheet="summary">…</section>.');
  return { props, source, sheets, links, documentTitle, bodyRange, titleRange, metaRange, headStart, usesPageUi };
}

function metadataJson(frontmatter: Props, accent: unknown): string {
  const metadata = { ...frontmatter };
  delete metadata.page_layout; // Derived from the first sheet, never saved separately.
  // Only a styled Page can introduce a Project color. Keep the stored color
  // on property-only writes so the metadata and inline style never diverge.
  if (accent === undefined) delete metadata.page_accent;
  else metadata.page_accent = accent;
  return JSON.stringify(metadata).replace(/</g, "\\u003c");
}

export function serializeHtmlPage(frontmatter: Props, body: string, projectAccent?: string): string {
  if (/^\s*(?:<!doctype\b|<\/?(?:html|head|body)\b)/i.test(body)) {
    throw new Error("Pass only the HTML body fragment, without html, head or body tags.");
  }
  const title = escapeText(String(frontmatter.title ?? ""));
  const checkedBody = inspect(`<!doctype html><html><head></head><body>${body}</body></html>`, true);
  if (checkedBody.source !== body) throw new Error("Pass only the HTML body fragment, without html, head or body tags.");
  const accent = checkedBody.usesPageUi
    ? pageAccent(projectAccent) ?? pageAccent(frontmatter.page_accent) ?? "emerald"
    : undefined;
  const json = metadataJson(frontmatter, accent);
  return `<!doctype html>
<html${accent ? ` data-page-accent="${accent}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
${META}${json}</script>
<style>${PAPER}</style>${accent ? pageUiHead() : ""}</head>
<body>${body}</body></html>`;
}

export function parseHtmlPage(raw: string) {
  const { props, sheets, links, source, documentTitle } = inspect(raw);
  const frontmatter: Props = { type: "Page", title: documentTitle, ...props };
  if (sheets.length) frontmatter.page_layout = { format: sheets[0]!.orientation === "landscape" ? "a4-landscape" : "a4" };
  const text = sheets.length ? sheets.map(s => {
    const prose = appSearchText(source.slice(s.textStart, s.textEnd)).text;
    return `## ${s.id}\n${s.title === s.id ? "" : s.title + "\n"}${prose}`;
  }).join("\n\n") : appSearchText(raw).text;
  return { frontmatter, body: text, source, links,
    sheets: sheets.map(({id, orientation, title}) => ({id, orientation, title})) };
}

export function replaceHtmlSheet(body: string, id: string, replacement: string): string {
  const sheet = inspect("<body>" + body + "</body>").sheets.find(s => s.id === id);
  if (!sheet) throw new Error("No sheet with that ID. Read the Page again.");
  const updated = body.slice(0, sheet.start) + replacement + body.slice(sheet.end);
  const next = inspect("<body>" + updated + "</body>", true).sheets.find(s => s.id === id);
  if (!next || next.end !== sheet.start + replacement.length) {
    throw new Error("Replace the inner HTML of one sheet only. Use project_upsert to change the sheet list.");
  }
  return updated;
}

/**
 * Change part of a Page that is already on disk. Only the body, and the title
 * and properties when `frontmatter` is given, are rewritten: everything else
 * in the file stays byte for byte, including a `<head>` Agent OS did not
 * write. Writing the wrapper again here would drop that head's styles from a
 * file an agent saved directly.
 */
export function editHtmlPage(raw: string, body: string, frontmatter?: Props): string {
  const { bodyRange, titleRange, metaRange, headStart, props } = inspect(raw);
  // A file with no <body> tags is its own body. Properties have nowhere to
  // go in it, so it takes the standard wrapper, which loses nothing.
  if (!bodyRange) return frontmatter ? serializeHtmlPage(frontmatter, body) : checked(body);
  const edits: [Range, string][] = [[bodyRange, body]];
  if (frontmatter) {
    const title = escapeText(String(frontmatter.title ?? ""));
    const json = metadataJson(frontmatter, props.page_accent);
    if (metaRange) edits.push([metaRange, json]);
    if (titleRange) edits.push([titleRange, title]);
    const missing = (titleRange ? "" : `<title>${title}</title>`) + (metaRange ? "" : `${META}${json}</script>`);
    if (missing) {
      if (headStart === null) throw new Error("This Page has no <head> to keep its properties in. Replace it whole with project_upsert.");
      edits.push([[headStart, headStart], missing]);
    }
  }
  // Last part first, so the earlier offsets still point at the right place.
  let next = raw;
  for (const [[start, end], text] of edits.sort((a, b) => b[0][0] - a[0][0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  return checked(next, body);
}

/** Refuse a document whose body is not sheets, or is not the body just written. */
function checked(html: string, body?: string): string {
  const { source } = inspect(html, true);
  if (body !== undefined && source !== body) throw new Error("Pass only the HTML body fragment, without html, head or body tags.");
  return html;
}

const NOTES_SHEET = /^notes(?:-(\d+))?$/i;
/** Height, in CSS pixels, a portrait sheet has for notes under their heading. */
const NOTES_HEIGHT = 840;
const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

/** A rough height for one note at the sheet's 16px text: about 38 full-width
 * characters to a line, 25px a line, and the paragraph's margin. */
function noteHeight(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? 1 : 0.55;
  return Math.ceil(Math.max(1, width) / 38) * 25 + 16;
}

/**
 * Notes share one sheet, named `notes`, as they share one section on a
 * Markdown Page. A sheet per note made ten notes into ten nearly empty pages.
 * A full sheet is followed by `notes-2`, so a note is never cut off below the
 * edge of the paper.
 */
export function appendHtmlNote(body: string, heading: string, text: string): string {
  const line = `<p data-note>${escapeText(text)}</p>`;
  const sheets = inspect("<body>" + body + "</body>").sheets;
  const number = (id: string) => Number(NOTES_SHEET.exec(id)?.[1] ?? 1);
  const notes = sheets.filter(sheet => NOTES_SHEET.test(sheet.id)).sort((a, b) => number(a.id) - number(b.id));
  const last = notes.at(-1);
  if (last) {
    const used = Array.from(body.slice(last.start, last.end).matchAll(/<p data-note>([\s\S]*?)<\/p>/g))
      .reduce((sum, match) => sum + noteHeight(match[1] ?? ""), 0);
    if (used + noteHeight(text) <= NOTES_HEIGHT) return body.slice(0, last.end) + line + body.slice(last.end);
  }
  const taken = new Set(sheets.map(sheet => sheet.id.toLowerCase()));
  let next = last ? number(last.id) + 1 : 1;
  while (taken.has(next === 1 ? "notes" : `notes-${next}`)) next += 1;
  const id = next === 1 ? "notes" : `notes-${next}`;
  return body + `\n<section data-sheet="${id}" data-orientation="portrait" aria-label="${escapeAttr(heading)}"><h2>${escapeText(heading)}</h2>${line}</section>`;
}
