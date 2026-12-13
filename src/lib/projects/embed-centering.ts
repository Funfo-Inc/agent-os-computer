/**
 * Vertical centering for HTML embedded in a Page.
 *
 * A page gives an embed a fixed viewport — the card's height, or on a slide the
 * space its headings and text leave — and agent-authored documents flow from
 * the top. So a short diagram in a tall frame sat at the top with the rest of
 * the frame empty below it, which on a slide reads as a broken layout. The
 * asset routes inject `embedCenterScript()` into a document a page embed asks
 * for (`?center=1`), and it moves short content to the middle of the frame.
 */

/** Query flag a page embed sets on its asset URL. */
export const EMBED_CENTER_PARAM = "center";

/**
 * Runs inside the framed document. It pads the top of the root by half the
 * empty space below the body, so the body sits in the middle of the frame.
 *
 * Padding the root, rather than making it a flex or grid container, leaves the
 * document's own layout alone: the body stays a block in normal flow (a flex
 * item with `margin: 0 auto` shrinks to its content), absolutely positioned
 * content keeps its containing block, and page-coordinate tooltips still line
 * up. It steps aside whenever it has nothing to do or could do harm:
 * - a document as tall as its frame (a full-height app, a long report) gets no
 *   padding;
 * - a root with a fixed or minimum height would scroll once padded, so it is
 *   retried as `border-box`, and taken back off for good if it still scrolls.
 */
function centerInViewport(win: Window, doc: Document): void {
  const root = doc.documentElement;
  let base: number | null = null;
  let shift = 0;
  let off = false;
  const clear = () => {
    root.style.removeProperty("padding-top");
    root.style.removeProperty("box-sizing");
    shift = 0;
  };
  const overflows = () => root.scrollHeight > root.clientHeight + 1;
  const fit = () => {
    const body = doc.body;
    if (!body || off) return;
    const rect = body.getBoundingClientRect();
    const marginBottom = parseFloat(win.getComputedStyle(body).marginBottom) || 0;
    // Where the body ends in the unshifted document, overflow included.
    const bottom =
      Math.max(rect.bottom, rect.top + body.scrollHeight) + marginBottom + win.scrollY - shift;
    const next = Math.floor((root.clientHeight - bottom) / 2);
    if (next === shift) return;
    if (next < 2) {
      clear();
      return;
    }
    if (base === null) base = parseFloat(win.getComputedStyle(root).paddingTop) || 0;
    shift = next;
    root.style.setProperty("padding-top", `${base + shift}px`, "important");
    if (!overflows()) return;
    root.style.setProperty("box-sizing", "border-box", "important");
    if (!overflows()) return;
    clear();
    off = true;
  };
  const start = () => {
    fit();
    if (doc.body) new ResizeObserver(fit).observe(doc.body);
    win.addEventListener("resize", fit);
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start);
  else start();
}

/** The script a page embed's document carries. Runs once, touches only the
 * root's inline style, and needs nothing from the host. The function travels
 * as source, so a toolchain that keeps function names (esbuild — tsx in tests)
 * leaves `__name(...)` calls in it that the framed document has no global for;
 * a local no-op stands in. */
export function embedCenterScript(): string {
  return `<script data-agent-os-center>(function(__name){(${centerInViewport.toString()})(window, document)})(function(f){return f});</script>`;
}

/** Insert markup right after the document's doctype — or at the very start
 * when it has none — so it runs before the document's own scripts. */
export function injectAfterDoctype(bytes: ArrayBuffer, markup: string): ArrayBuffer {
  const html = new TextDecoder().decode(bytes);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  const at = doctype?.[0].length ?? 0;
  return new TextEncoder().encode(html.slice(0, at) + markup + html.slice(at)).buffer as ArrayBuffer;
}
