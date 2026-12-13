"use client";

import { Loader2 } from "lucide-react";
import * as React from "react";

import { useT } from "@/lib/i18n";
import { embedThemeScript } from "@/lib/projects/embed-theme";

const CodeRenderer = React.lazy(() => import("./code"));

/**
 * Render an HTML document two ways: the live page (default) and its
 * highlighted source. Agents emit a lot of self-contained HTML reports
 * (`outputs/*.html`) that are far more useful rendered than read as markup,
 * but keeping a one-click jump to source helps when a report misbehaves.
 *
 * The rendered view is a sandboxed `<iframe>`. Its document comes from one of
 * two places:
 *
 *   - `srcDoc={text}` whenever the JSON preview already delivered the whole
 *     file (every file under the 256 KiB preview cap). The viewer shell has
 *     paid for that read by the time we mount, so the page paints at once —
 *     no second round trip, and nothing for the browser to queue. A file
 *     preview used to cost two runtime reads (one for the source tab, one for
 *     the frame's own navigation to `?mode=inline`), each a shell exec on the
 *     agent computer, and the frame showed a bare white box for the whole
 *     second read — long enough that people reported the preview as broken
 *     when the agent was busy running commands of its own.
 *   - `src={inlineUrl}` (the same-origin byte URL, served as `text/html`)
 *     only for files past that cap, where `text` is truncated or null. That
 *     path shows a loading indicator until the frame's `load` event.
 *
 * Security is identical in both: the iframe is sandboxed WITHOUT
 * `allow-same-origin`, so the document lands in an opaque origin whether it
 * came from `srcDoc` or from our own URL. Scripts in the report run (charts,
 * sortable tables still work) but can't reach the control-plane origin — no
 * parent DOM, no cookies, no same-origin `fetch`/storage. We keep
 * `allow-popups`/`-forms` for report links and the occasional form, but
 * deliberately omit `allow-top-navigation` so a report can't hijack the tab.
 *
 * The source tab only appears when we actually have the text body — for
 * files past the cap `content` is null and we show the rendered view alone.
 */
const IFRAME_SANDBOX =
  "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals";

/**
 * A free share from a Mac, which anyone can publish: scripts only. No new
 * windows (one could carry what a visitor typed to another site), no forms,
 * no dialogs. The file's own header says the same (`ACCOUNT_FILE_CSP`).
 */
export const STRICT_FRAME_SANDBOX = "allow-scripts";

const subscribeNever = () => () => {};

type HtmlView = "preview" | "source";

export function HtmlRenderer({
  inlineUrl,
  text,
  truncated,
  theme,
  strictFrame = false,
}: {
  inlineUrl: string;
  /** Text body for the source tab; null when the file was too large to inline as JSON. */
  text: string | null;
  truncated?: boolean;
  theme?: "light" | "dark";
  /** Frame it with `STRICT_FRAME_SANDBOX` (a free share from a Mac). */
  strictFrame?: boolean;
}) {
  const sandbox = strictFrame ? STRICT_FRAME_SANDBOX : IFRAME_SANDBOX;
  const t = useT();
  const hasSource = typeof text === "string";
  // A truncated body is the first 256 KiB of a bigger file — fine to read as
  // source, wrong to render as the page (it would cut off mid-document).
  const canInline = hasSource && !truncated;
  const [view, setView] = React.useState<HtmlView>("preview");
  const themedText = React.useMemo(() => {
    if (!canInline || !theme) return text;
    // Preserve the document's own layout and palette; only select the theme
    // it already defines. Source/copy/download remain the original bytes.
    return (text as string).replace(/<head\b[^>]*>/i, head => head + embedThemeScript(theme));
  }, [canInline, text, theme]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {hasSource ? (
        <div className="flex shrink-0 items-center gap-1 border-b border-border bg-background px-4 py-2">
          <ViewTab
            active={view === "preview"}
            label={t("Preview")}
            onClick={() => setView("preview")}
          />
          <ViewTab
            active={view === "source"}
            label={t("Source")}
            onClick={() => setView("source")}
          />
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        {view === "source" && hasSource ? (
          <React.Suspense
            fallback={
              <div className="flex h-full w-full items-center justify-center p-6 text-xs text-muted-foreground">
                {t("Loading viewer…")}
              </div>
            }
          >
            <CodeRenderer
              text={text as string}
              lang="html"
              truncated={truncated}
              theme={theme}
            />
          </React.Suspense>
        ) : canInline ? (
          <iframe
            srcDoc={themedText as string}
            title={t("HTML preview")}
            sandbox={sandbox}
            referrerPolicy="no-referrer"
            className="h-full w-full border-0 bg-background"
            style={theme ? { colorScheme: theme } : undefined}
          />
        ) : (
          <FetchedFrame inlineUrl={inlineUrl} title={t("HTML preview")} loadingLabel={t("Loading viewer…")} sandbox={sandbox} />
        )}
      </div>
    </div>
  );
}

/**
 * The large-file path: the frame navigates to the byte URL itself, so the
 * document arrives only after another runtime read. Until the frame reports
 * `load` we draw a spinner over it — a blank white box with nothing happening
 * reads as "broken", and there is no other signal that a read is in flight.
 * (`load` fires on the element even though the document is cross-origin to
 * us, so no sandbox relaxation is needed to observe it.)
 *
 * The frame is client-only. Server-rendered (the public `/p/files` page), its
 * `src` starts loading while the HTML parses, `load` fires before hydration
 * attaches `onLoad`, and the spinner never clears — nor can we ask the frame
 * afterwards, since its sandboxed document is opaque to us. Loading is keyed
 * to the URL that finished rather than reset in an effect, so a fast `load`
 * can't land before the reset and be wiped out by it.
 */
function FetchedFrame({
  inlineUrl,
  title,
  loadingLabel,
  sandbox,
}: {
  inlineUrl: string;
  title: string;
  loadingLabel: string;
  sandbox: string;
}) {
  const hydrated = React.useSyncExternalStore(subscribeNever, () => true, () => false);
  const [loadedUrl, setLoadedUrl] = React.useState<string | null>(null);
  const loaded = loadedUrl === inlineUrl;

  return (
    <div className="relative h-full w-full">
      {hydrated ? (
        <iframe
          src={inlineUrl}
          title={title}
          sandbox={sandbox}
          referrerPolicy="no-referrer"
          onLoad={() => setLoadedUrl(inlineUrl)}
          className="h-full w-full border-0 bg-white"
        />
      ) : null}
      {loaded ? null : (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-background/80 text-xs text-muted-foreground"
        >
          <Loader2 className="size-3.5 animate-spin" />
          {loadingLabel}
        </div>
      )}
    </div>
  );
}

function ViewTab({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        "rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring " +
        (active
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:bg-muted/40 hover:text-foreground")
      }
    >
      {label}
    </button>
  );
}

export default HtmlRenderer;
