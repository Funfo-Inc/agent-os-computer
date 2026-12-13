"use client";

import * as React from "react";

import { useIsDarkTheme } from "@/hooks/use-dark-theme";
import { useT } from "@/lib/i18n";

/**
 * Lazy-load a shiki highlighter (lots of grammar JSON inside) and render
 * the file as syntax-highlighted HTML. Falls back to a plain `<pre>` while
 * the highlighter is initializing, and on highlight error — we never want
 * an unparseable text file to wedge the preview modal.
 *
 * Shiki ships a single shared highlighter instance lazily: subsequent code
 * previews reuse it instead of paying the grammar-loading cost again. We
 * keep the lang/theme list tight (loaded on demand) so the lazy chunk
 * stays manageable.
 */
type HighlighterLite = {
  codeToHtml: (
    code: string,
    options: { lang: string; theme: string },
  ) => string;
  loadLanguage?: (lang: string) => Promise<void>;
};

let highlighterPromise: Promise<HighlighterLite> | null = null;
const loadedLangs = new Set<string>(["text"]);

async function getSharedHighlighter(): Promise<HighlighterLite> {
  if (highlighterPromise) return highlighterPromise;
  highlighterPromise = (async () => {
    const shiki = (await import("shiki")) as unknown as {
      createHighlighter: (input: {
        themes: string[];
        langs: string[];
      }) => Promise<HighlighterLite>;
    };
    return shiki.createHighlighter({
      themes: ["github-light", "github-dark"],
      langs: ["text"],
    });
  })();
  return highlighterPromise;
}

export function CodeRenderer({
  text,
  lang,
  truncated,
  theme,
}: {
  text: string;
  lang: string;
  truncated?: boolean;
  /** A fixed theme for the highlight tokens. Without one they follow the
   * page: light, or dark when `<html>` carries the `.dark` class. */
  theme?: "light" | "dark";
}) {
  const t = useT();
  const pageIsDark = useIsDarkTheme();
  const scheme = theme ?? (pageIsDark ? "dark" : "light");
  const [html, setHtml] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const highlighter = await getSharedHighlighter();
        if (lang !== "text" && !loadedLangs.has(lang) && highlighter.loadLanguage) {
          try {
            await highlighter.loadLanguage(lang);
            loadedLangs.add(lang);
          } catch {
            // Unknown / unsupported grammar — fall back to plain text.
            // Cache the fallback so we don't retry on every render.
            loadedLangs.add(lang);
          }
        }
        const themeName = scheme === "dark" ? "github-dark" : "github-light";
        const effectiveLang = loadedLangs.has(lang) ? lang : "text";
        const out = highlighter.codeToHtml(text, {
          lang: effectiveLang,
          theme: themeName,
        });
        if (!cancelled) setHtml(out);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [text, lang, scheme]);

  if (error) {
    return (
      <div className="h-full min-h-0 w-full overflow-auto bg-muted/10 p-4">
        <p className="mb-2 text-[11px] text-muted-foreground">
          {t("Highlighter failed ({error}). Showing raw text.", { error })}
        </p>
        <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed">
          {text}
        </pre>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 w-full overflow-auto">
      {html === null ? (
        <pre className="whitespace-pre-wrap break-words p-4 font-mono text-[12px] leading-relaxed">
          {text}
        </pre>
      ) : (
        <div
          className="shiki-host overflow-x-auto p-4 font-mono text-[12px] leading-relaxed [&_pre]:!bg-transparent [&_pre]:!m-0 [&_pre]:!p-0"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
      {truncated ? (
        <p className="mx-4 mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
          {t("Preview truncated at 256 KiB — download the file to read the rest.")}
        </p>
      ) : null}
    </div>
  );
}

export default CodeRenderer;
