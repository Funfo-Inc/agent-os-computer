import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";

export function searchSnippet(
  source: string,
  query: string,
  length = 180,
): string {
  const text = source.replace(/\s+/g, " ").trim();
  const terms = query
    .normalize("NFKC")
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  let normalized = "";
  const offsets: number[] = [];
  for (const part of new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  }).segment(text)) {
    const value = part.segment.normalize("NFKC").toLocaleLowerCase();
    normalized += value;
    for (let i = 0; i < value.length; i++) offsets.push(part.index);
  }
  const positions = terms
    .map((term) => normalized.indexOf(term))
    .filter((i) => i >= 0);
  const index = positions.length ? offsets[Math.min(...positions)]! : 0;
  const start = Math.max(0, index - 50);
  return `${start ? "…" : ""}${text.slice(start, start + length)}${start + length < text.length ? "…" : ""}`;
}
export function containsSearchText(text: string, query: string): boolean {
  const haystack = text.normalize("NFKC").toLocaleLowerCase();
  return query
    .normalize("NFKC")
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}
/** Cards prefer the first sheet's opening paragraph over headings and controls.
 * Search keeps all visible words. Both paths parse HTML without running it. */
export function appSearchText(html: string, mode: "search" | "card" = "search"): { title: string; text: string } {
  const chunks: string[] = [];
  let title = "";
  let opening = "";
  let seenSheet = false;
  const visit = (node: Html.Node, inTitle = false) => {
    const start = chunks.length;
    if ("tagName" in node) {
      if (mode === "card") {
        if (node.tagName === "section" && node.attrs.some(attr => attr.name === "data-sheet")) {
          if (seenSheet) return;
          seenSheet = true;
        }
        if (["header", "footer", "button", "select"].includes(node.tagName)) return;
      }
      if (
        ["script", "style", "noscript", "template", "svg"].includes(
          node.tagName,
        )
      )
        return;
      if (
        node.attrs.some(
          (attr) =>
            attr.name === "hidden" ||
            (attr.name === "aria-hidden" && attr.value === "true") ||
            (attr.name === "style" &&
              /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
                attr.value,
              )),
        )
      )
        return;
      inTitle ||= node.tagName === "title";
      if (
        ["p", "div", "section", "li", "td", "br", "h1", "h2", "h3"].includes(
          node.tagName,
        )
      )
        chunks.push(" ");
    }
    if ("value" in node) {
      if (inTitle) title += node.value;
      else chunks.push(node.value);
    }
    if ("childNodes" in node)
      for (const child of node.childNodes) visit(child, inTitle);
    if (mode === "card" && !opening && "tagName" in node && node.tagName === "p") {
      opening = chunks.slice(start).join("").trim();
    }
    if (
      "tagName" in node &&
      ["p", "div", "section", "li", "td", "h1", "h2", "h3"].includes(
        node.tagName,
      )
    )
      chunks.push(" ");
  };
  visit(parse(html));
  // A dashboard without paragraphs often puts a label and a value in
  // adjacent spans. Separate them on the card without changing search tokens.
  const text = opening || chunks.join(mode === "card" ? " " : "");
  return { title: title.trim(), text: text.replace(/\s+/g, " ").trim() };
}
