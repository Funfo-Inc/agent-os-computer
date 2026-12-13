"use client";

import * as React from "react";
import { useVisualThemeCss } from "./use-visual-theme";
import { useQuery } from "@tanstack/react-query";
import { Download, Expand, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SandboxedHtmlFrame } from "@/components/ui/sandboxed-html-frame";
import { FilePreviewFrame } from "@/components/workspace-preview/modal";
import { ShareFileButton } from "@/components/workspace-preview/share-file";
import { useStoppedToolOverride } from "@/components/chat/run-state-context";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { parseVisualReference, type VisualReference } from "@/lib/chat/visual-artifact";
import { decodeVisualArtifact, readVisualBytes, visualFileUrl } from "@/lib/chat/load-visual-artifact";
import { chatKeys } from "@/lib/query/keys";
import { useInView } from "@/hooks/use-in-view";
import { useLocale, useT } from "@/lib/i18n";
import { ChatComposerContext } from "./chat-composer-context";
import { composeProductSelection } from "@/lib/chat/product-selection";
import type { ProductSelection } from "./visual-products";
import { cn } from "@/lib/utils";

const VisualMap = React.lazy(() => import("./visual-map").then((m) => ({ default: m.VisualMap })));
const VisualProducts = React.lazy(() => import("./visual-products").then((m) => ({ default: m.VisualProducts })));

/** The most the html-design skill lets a chat visual be, so one written to it always shows whole. */
const CHAT_VISUAL_MIN_CAP_PX = 480;
/** Share of the thread's visible height a taller visual takes before it scrolls inside. */
const CHAT_VISUAL_VIEW_SHARE = 0.75;

export function CopilotVisualArtifactCard({ status, result }: { status: "inProgress" | "executing" | "complete"; result?: string }) {
  const t = useT();
  const stopped = useStoppedToolOverride(status);
  const ref = React.useMemo(() => parseVisualReference(result), [result]);
  if (!ref) return <div className="my-2 flex items-center gap-2 rounded-lg bg-muted/30 px-3 py-4 text-xs text-muted-foreground">{status !== "complete" && !stopped && <Loader2 className="size-3.5 animate-spin" />}{t(stopped ? "Visual preparation stopped." : status === "complete" ? "This visual could not be presented." : "Preparing the visual…")}</div>;
  return <VisualArtifactCard key={`${ref.agentSlug}:${ref.path}:${ref.sha256}`} reference={ref} />;
}

function VisualArtifactCard({ reference: ref }: { reference: VisualReference }) {
  const themeCss = useVisualThemeCss();
  const t = useT();
  const { locale } = useLocale();
  const sendUserMessage = React.useContext(ChatComposerContext);
  const [selection, setSelection] = React.useState<ProductSelection>(null);
  const [selectionError, setSelectionError] = React.useState(false);
  const selecting = React.useRef(false);
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const [expanded, setExpanded] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const visible = useInView(root, { margin: "200px", once: true });
  const [downloadError, setDownloadError] = React.useState(false);
  const cap = useChatVisualCap(root);
  const [contentHeight, setContentHeight] = React.useState(0);
  const query = useQuery({
    queryKey: chatKeys.visual(workspaceSlug || "current", ref.agentSlug, ref.path, ref.sha256),
    enabled: visible,
    queryFn: async ({ signal }) => {
      const response = await apiFetch(visualFileUrl(ref), { signal });
      const bytes = await readVisualBytes(response);
      return decodeVisualArtifact(bytes, ref);
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const download = () => {
    if (!query.data) return;
    try {
      setDownloadError(false);
      // Download precisely the bytes this card verified, even if the source
      // file changes after loading. No auth-bearing URL leaves the app.
      const url = URL.createObjectURL(new Blob([new Uint8Array(query.data.bytes)], { type: ref.kind === "html" ? "text/html" : "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = ref.path.split("/").pop() ?? "visual.html";
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setDownloadError(true); }
  };
  // Frames wait for the theme tokens too (see useVisualThemeCss).
  const data = themeCss ? query.data : undefined;
  const selectProduct = sendUserMessage && data?.products ? (index: number) => {
    if (selecting.current) return;
    selecting.current = true;
    setSelectionError(false);
    setSelection({ index, pending: true });
    void sendUserMessage(composeProductSelection(data.products!, index, locale))
      .catch(() => { setSelection(null); setSelectionError(true); })
      .finally(() => {
        selecting.current = false;
        setSelection((current) => current ? { ...current, pending: false } : null);
      });
  } : undefined;
  const productActions = { onSelectOffer: selectProduct, selection, selectionError };
  const actionSize = ref.kind === "products" ? "min-h-[44px] min-w-[44px]" : "max-md:size-10";
  const openButton = <Button variant="ghost" size="icon-sm" className={actionSize} title={t("Open file")} aria-label={t("Open file")} onClick={() => setExpanded(true)} disabled={!data}><Expand className="size-3.5" /></Button>;
  const downloadButton = <Button variant="ghost" size="icon-sm" className={actionSize} title={t("Download")} aria-label={t("Download")} disabled={!data} onClick={download}><Download className="size-3.5" /></Button>;
  const error = query.error && <div role="status" className={cn("flex items-start gap-2 px-3 py-5 text-xs text-muted-foreground", ref.kind === "html" && "rounded-lg bg-muted/30")}><p className="flex-1">{t(query.error.message === "This file has changed since it was presented. Ask the agent to present the new version." ? query.error.message : "Could not load this visual. The saved file may be unavailable or you may no longer have access.")}</p><Button size="icon-sm" variant="ghost" title={t("Retry")} aria-label={t("Retry")} onClick={() => void query.refetch()}><RotateCcw className="size-3.5" /></Button></div>;
  const preview = expanded && data && <FilePreviewFrame open onClose={() => setExpanded(false)} name={ref.title} path={ref.path} actions={<>
    <Button size="icon-sm" variant="ghost" className={actionSize} title={t("Download")} aria-label={t("Download")} onClick={download}><Download className="size-4" /></Button>
    {ref.kind === "html" && <><span className="mx-1 h-5 w-px bg-border" aria-hidden /><ShareFileButton agentSlug={ref.agentSlug} path={ref.path} /></>}
  </>}>
    <div className="h-full overflow-auto"><React.Suspense fallback={<VisualLoading />}>{data.map ? <VisualMap visual={data.map} /> : data.products ? <VisualProducts visual={data.products} expanded {...productActions} /> : <SandboxedHtmlFrame html={data.content} title={ref.title} headCss={themeCss} followAppScheme fit="natural" className="rounded-none" />}</React.Suspense></div>
  </FilePreviewFrame>;
  const downloadFailed = downloadError && <p role="status" className={cn("text-xs text-destructive", ref.kind === "html" ? "mt-1" : "px-3 py-2")}>{t("Could not download this file.")}</p>;
  const cardClass = "overflow-hidden rounded-lg border bg-card text-card-foreground";
  const cardHeader = <div className="flex items-center gap-2 border-b px-3 py-2">
    <h3 className="min-w-0 flex-1 truncate text-xs font-medium" title={ref.title}>{ref.title}</h3>
    {openButton}
    {downloadButton}
    {ref.kind === "html" && <ShareFileButton compact className="max-md:size-10" agentSlug={ref.agentSlug} path={ref.path} />}
  </div>;

  if (ref.kind === "html") {
    // No card around an HTML visual that fits: it reads as part of the reply,
    // at its full height (html-design tells agents to draw just the chart, no
    // page around it). Its actions float in on hover; a touch screen has no
    // hover, so a coarse pointer gets them as a row under the visual instead
    // of over its content. No backdrop blur on them: over the sandboxed
    // (out-of-process) frame Chromium paints the blur's backdrop as an opaque
    // patch, even while the bar is invisible.
    //
    // A visual taller than `cap` keeps that height and scrolls inside, so the
    // whole frame fits on screen (an older full-page visual can run to tens of
    // thousands of pixels, and a page sized to its own frame, `100vh` plus
    // padding, would grow forever). It takes the map's card then: a box that
    // scrolls needs edges, and its actions move to the header instead of
    // floating over content that scrolls under them. Clamped mode for every
    // visual: switching modes reloads the frame, which would undo a click that
    // grew it past the cap. The frame keeps its slot either way, so gaining or
    // losing the card doesn't remount it.
    const tall = contentHeight > cap;
    return (
      <div ref={root} data-tool-card="true" data-tool-name="present_visual" className={cn("group/visual relative my-2 min-w-0", tall && cardClass)}>
        {tall && cardHeader}
        {error || (!data ? <VisualLoading className="rounded-lg bg-muted/30" /> : <SandboxedHtmlFrame html={data.content} title={ref.title} headCss={themeCss} followAppScheme fit="clamped" maxPx={cap} onContentHeight={setContentHeight} className={tall ? "rounded-none" : "rounded-lg"} />)}
        {data && !tall && <div className={cn(
          "absolute right-2 top-2 z-10 flex items-center gap-0.5 rounded-lg border bg-card p-0.5 shadow-sm",
          "opacity-0 transition-opacity group-hover/visual:opacity-100 has-focus-visible:opacity-100 has-data-popup-open:opacity-100",
          "pointer-coarse:static pointer-coarse:mt-1 pointer-coarse:ml-auto pointer-coarse:w-fit pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:p-0 pointer-coarse:opacity-100 pointer-coarse:shadow-none",
        )}>
          {openButton}
          {downloadButton}
          <ShareFileButton compact className="max-md:size-10" agentSlug={ref.agentSlug} path={ref.path} />
        </div>}
        {downloadFailed}
        {preview}
      </div>
    );
  }

  // A product comparison is the app's own interface too: real listing photos
  // and an explicit product-selection action through the normal chat composer.
  if (ref.kind === "products") {
    return (
      <div ref={root} data-tool-card="true" data-tool-name="present_visual" className="my-3 min-w-0">
        <div className="sr-only">{ref.title}</div>
        {error || (!data?.products ? <VisualLoading /> : <React.Suspense fallback={<VisualLoading />}>
          <VisualProducts visual={data.products} {...productActions} />
        </React.Suspense>)}
        <div className="flex justify-end gap-1">{openButton}{downloadButton}</div>
        {downloadFailed}
        {preview}
      </div>
    );
  }

  // A map keeps its card: it is the app's own interface (pins, zoom, place
  // list), not a page the agent wrote, and its controls sit where hover
  // actions would.
  return (
    <div ref={root} data-tool-card="true" data-tool-name="present_visual" className={cn("my-2 min-w-0", cardClass)}>
      {cardHeader}
      {error || (!data?.map ? <VisualLoading /> : <React.Suspense fallback={<VisualLoading />}>
        {data.map.description && <p className="break-words border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">{data.map.description}</p>}
        <VisualMap visual={data.map} />
      </React.Suspense>)}
      {downloadFailed}
      {preview}
    </div>
  );
}

/**
 * How tall an HTML visual draws before it scrolls inside: three quarters of
 * the thread's visible height, so the frame's top and bottom fit on screen at
 * once and a phone keeps some thread to swipe past it. Follows the thread as
 * the window resizes.
 */
function useChatVisualCap(root: React.RefObject<HTMLElement | null>) {
  const [cap, setCap] = React.useState(CHAT_VISUAL_MIN_CAP_PX);
  React.useEffect(() => {
    const scroller = scrollParent(root.current);
    const measure = () => {
      const view = scroller?.clientHeight || window.innerHeight;
      setCap(Math.max(CHAT_VISUAL_MIN_CAP_PX, Math.round(view * CHAT_VISUAL_VIEW_SHARE)));
    };
    measure();
    if (!scroller) {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [root]);
  return cap;
}

function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let element = node?.parentElement ?? null; element; element = element.parentElement) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(element).overflowY)) return element;
  }
  return null;
}

function VisualLoading({ className }: { className?: string }) {
  const t = useT();
  return <div className={cn("flex min-h-40 items-center justify-center gap-2 text-xs text-muted-foreground", className)}><Loader2 className="size-3.5 animate-spin" />{t("Loading visual…")}</div>;
}
