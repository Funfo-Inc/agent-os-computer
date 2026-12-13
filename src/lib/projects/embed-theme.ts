/**
 * Light or dark for HTML embedded in a Page.
 *
 * An agent's document styles itself for the reader's system theme
 * (`prefers-color-scheme`) — right for a standalone file, wrong inside a page
 * that has a scheme of its own: a document on a light slide rendered dark
 * because the reader's laptop was in dark mode. So the page decides. Its embed
 * asks for its asset with `?theme=light|dark`, and the asset routes inject
 * `embedThemeScript()`, which makes the document see that scheme in every way
 * agent-authored HTML asks for one:
 * - the `html.dark` / `html.light` classes (the `html-design` skill's hooks);
 * - `@media (prefers-color-scheme: …)` rules in its own stylesheets;
 * - `matchMedia("(prefers-color-scheme: …)")` in its scripts (chart palettes).
 * An iframe's `color-scheme` would be the natural lever, but Chromium does not
 * pass it through to the framed document's media queries.
 */

export type EmbedScheme = "light" | "dark";

/** Query flag a page embed sets on its asset URL, and the embed line's param
 * for a scheme someone chose (`[label](html:app.html?theme=dark)`). */
export const EMBED_THEME_PARAM = "theme";
export const WIDGET_THEME_MESSAGE = "funfo:widget-theme";

/** A stored or requested scheme, or null for anything else. */
export function parseEmbedScheme(raw: unknown): EmbedScheme | null {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return value === "light" || value === "dark" ? value : null;
}

/**
 * Runs inside the framed document, before its own scripts. `matchMedia` is
 * answered from the start; classes and stylesheets are set once the document
 * has parsed — the frame stays hidden until it loads, so nothing paints first.
 * Only what the document itself defines is touched: the root's classes are
 * added to (never replaced), and a stylesheet loaded from elsewhere, which the
 * document could not read either, is left alone.
 */
function applyScheme(win: Window, doc: Document, scheme: EmbedScheme, liveMessage?: string): void {
  // A `prefers-color-scheme` test becomes one that is always true or always
  // false, so compound queries (`… and (min-width: 600px)`) keep their other half.
  const rewrite = (query: string) =>
    query.replace(/\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)/gi, (_match, wanted: string) =>
      wanted.toLowerCase() === scheme ? "(min-width: 0px)" : "(max-width: -1px)",
    );
  const matchMedia = win.matchMedia.bind(win);
  let scriptReadsPalette = false;
  win.matchMedia = (query: string) => {
    const rewritten = rewrite(String(query));
    if (rewritten !== query) scriptReadsPalette = true;
    return matchMedia(rewritten);
  };
  const originals = new WeakMap<MediaList, string>();
  const fixMedia = (media?: MediaList) => {
    if (!media) return;
    const original = originals.get(media) ?? media.mediaText;
    if (!/prefers-color-scheme/i.test(original)) return;
    if (liveMessage) originals.set(media, original);
    media.mediaText = rewrite(original);
  };
  const fix = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      fixMedia((rule as CSSMediaRule).media);
      const nested = (rule as CSSGroupingRule).cssRules;
      if (nested) fix(nested);
    }
  };
  const apply = () => {
    const root = doc.documentElement;
    root.classList.toggle("dark", scheme === "dark");
    root.classList.toggle("light", scheme === "light");
    root.style.setProperty("color-scheme", scheme);
    for (const sheet of Array.from(doc.styleSheets)) {
      try {
        fixMedia(sheet.media);
        fix(sheet.cssRules);
      } catch {
        // A cross-origin sheet: its rules are not readable, so not ours to change.
      }
    }
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", apply);
  else apply();
  if (liveMessage) {
    win.addEventListener("message", ({ source, data }) => {
      if (source !== win.parent || data?.type !== liveMessage) return;
      const next = data.scheme;
      if ((next !== "light" && next !== "dark") || next === scheme) return;
      if (scriptReadsPalette) {
        // A chart may have picked its canvas colors just once at startup.
        win.parent.postMessage({ type: liveMessage + "-reload", scheme: next }, "*");
        return;
      }
      scheme = next;
      apply();
    });
  }
}

/** The script a page embed's document carries for `scheme`. Like the
 * centering script, the function travels as source, with a local no-op for a
 * toolchain's `__name` helper. */
export function embedThemeScript(scheme: EmbedScheme, interactive = false): string {
  const live = interactive ? ", " + JSON.stringify(WIDGET_THEME_MESSAGE) : "";
  return `<script data-agent-os-theme>(function(__name){(${applyScheme.toString()})(window, document, ${JSON.stringify(scheme)}${live})})(function(f){return f});</script>`;
}
