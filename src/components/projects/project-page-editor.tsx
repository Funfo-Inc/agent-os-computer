"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import toast from "react-hot-toast";
import { AlertTriangle, ArrowUpRight, Check, Loader2, Pencil, Redo2, Undo2 } from "lucide-react";

import { PageFormatIcon, TablesIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import type { SelectionAgent, SelectionPosition } from "@/lib/discussion/selection-quotes";

import { useAnchorDiscussionDock } from "./anchor-discussion-dock";
import { isHtmlPagePath } from "@/lib/projects/artifact-anchors";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { HtmlPageViewer, pageTables } from "./html-page-viewer";
import { ProjectAssetViewer } from "./project-asset-viewer";
import { saveWidgetExport } from "./widget-export";
import { LoadErrorPane } from "./load-error";
import { DeletePageDialog, PageMenu } from "./page-delete";
import { PageHistoryButton, PageHistorySheet } from "./page-history-panel";
import {
  ProjectWriteConflict,
  useCreateDbTable,
  useDebouncedCallback,
  useDeletePage,
  usePageSave,
  useProjectPage,
  useProjectTree,
} from "./project-hooks";
import { isGeneratedTitle } from "./project-identity";
import { PagePublishControl } from "./project-page-publish";
import type { BodyEditorHistory } from "./blocknote-body-editor";
import type { PageSectionRequest } from "./page-agent-menu";
import { ProjectFindContent } from "./project-find";
import { ProjectPageView } from "./project-page-view";
import { PROJECT_VIEW_POLL_MS } from "./project-live-refresh";
import { PageFormatDialog } from "./page-format-dialog";
import { PageEditorCanvas } from "./page-editor-canvas";
import { PaperProperties, PaperType } from "./paper-metadata";
import { PageSelectionAction } from "./page-selection-action";
import { PAGE_FORMATS, readPageFormat, readPagePinned, readPageVisibility, SYSTEM_PAGE_PROPERTIES, withPagePinned, withPageVisibility, type PageVisibility } from "./page-format";
import { collapseContext, diffLines, hasChanges } from "./text-diff";
import { INTRO_PAGE_PATH } from "@/lib/projects/intro-page";
import type { ProjectPage, TreeEntry } from "./types";

// BlockNote is a browser-only editor (ProseMirror needs the DOM), so it must be
// a client-only dynamic import under the App Router (projects-ui.md §8.6).
const BlockNoteBodyEditor = dynamic(
  () => import("./blocknote-body-editor").then((m) => m.BlockNoteBodyEditor),
  { ssr: false, loading: () => <Skeleton className="h-96 w-full" /> },
);

const AUTOSAVE_MS = 1500;

/** Borderless value input for a Notion-style property row. */
const PROPERTY_INPUT =
  "w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground/50";

/** Wrap a long title at the paper margin, including after the pane is resized. */
function PageTitleInput(props: React.ComponentProps<"textarea">) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const resize = React.useCallback(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "0px";
    // Whole lines at the exact line height: scrollHeight rounds (38.4 → 40),
    // and on paper that would push every sheet's breaks off the PDF's.
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
    element.style.height = lineHeight > 0
      ? `${Math.max(1, Math.round(element.scrollHeight / lineHeight)) * lineHeight}px`
      : `${element.scrollHeight}px`;
  }, []);
  React.useLayoutEffect(resize, [props.value, resize]);
  React.useEffect(() => {
    if (!ref.current) return;
    let width = -1;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      resize();
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [resize]);
  return <textarea {...props} ref={ref} rows={1} data-page-title="" />;
}

/** Keep page actions below the shell's breadcrumb as the document scrolls.
 * The zero-height wrapper preserves the page's existing top spacing. */
function PageToolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div data-page-toolbar="" className="@container/page-toolbar sticky top-0 z-20 h-0 print:hidden">
      <div className={cn(
        "flex min-h-18 items-center justify-between gap-4 bg-background/90 px-4 py-4 backdrop-blur-md @max-[32rem]/page-toolbar:gap-2 @max-[32rem]/page-toolbar:px-3",
        className,
      )}>
        {children}
      </div>
    </div>
  );
}

/** One property under the title: muted label column, borderless value. The
 * document look (no bordered form fields) is the point — projects-ui.md §3.4
 * says frontmatter is edited through a properties panel, never raw YAML. */
function PropertyRow({
  label,
  labelTitle,
  children,
}: {
  label: string;
  labelTitle?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex items-center gap-3 rounded-md px-1 py-1 hover:bg-muted/40">
      <span className="w-32 shrink-0 truncate text-sm text-muted-foreground max-md:w-24" title={labelTitle}>
        {label}
      </span>
      {children}
    </div>
  );
}

type SaveStatus = "idle" | "saving" | "saved" | "error";

function scalar(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** Distinct concept types already used in the bundle, offered as datalist
 * suggestions on the Type row. "Collection" is schema plumbing, not a page
 * type, so it is excluded. */
function collectTypes(entries: TreeEntry[] | undefined, into = new Set<string>()): Set<string> {
  for (const entry of entries ?? []) {
    if (entry.type && entry.type !== "Collection") into.add(entry.type);
    collectTypes(entry.children, into);
  }
  return into;
}

/** The editable projection of a page — the shape the editor holds as state
 * and snapshots for the dirty check. Key order matters: snapshots compare via
 * JSON.stringify. */
function editStateOf(page: ProjectPage): {
  title: string;
  typeText: string;
  tagsText: string;
  scalars: Record<string, string>;
  body: string;
} {
  const scalars: Record<string, string> = {};
  for (const [key, value] of Object.entries(page.frontmatter)) {
    if (SYSTEM_PAGE_PROPERTIES.has(key)) continue;
    const s = scalar(value);
    if (s !== null) scalars[key] = s;
  }
  return {
    title: isGeneratedTitle(page.title) ? "" : page.title,
    typeText: typeof page.frontmatter.type === "string" ? page.frontmatter.type : "",
    tagsText: Array.isArray(page.frontmatter.tags)
      ? (page.frontmatter.tags as unknown[]).filter((v): v is string => typeof v === "string").join(", ")
      : "",
    scalars,
    body: page.body,
  };
}

/** Reconstruct a frontmatter object from the edited fields, preserving field
 * order and any values the UI does not model (arrays/objects pass through). */
function buildFrontmatter(
  base: Record<string, unknown>,
  title: string,
  typeText: string,
  tags: string[],
  scalars: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  if ("title" in base || title) out.title = title;
  // Hidden properties have no editable controls. Preserve their original
  // values and types rather than round-tripping the editor's text state.
  if (!readPageVisibility(base).metadata) return out;
  // OKF requires a non-empty `type` — a blanked input falls back to what the
  // page already had (and "Page" as the last resort).
  out.type =
    typeText.trim() || (typeof base.type === "string" && base.type ? base.type : "Page");
  out.tags = tags;
  for (const [key, value] of Object.entries(scalars)) {
    const original = base[key];
    // Preserve numbers as numbers when the edited text is still numeric.
    out[key] = typeof original === "number" && value.trim() !== "" && !Number.isNaN(Number(value))
      ? Number(value)
      : value;
  }
  return out;
}

function EditorInner({
  page,
  projectId,
  path,
  onNavigate,
  refetch,
  onDone,
  onRequestSection,
  discussionEntry,
}: {
  page: ProjectPage;
  projectId: string;
  path: string;
  onNavigate: (path: string) => void;
  refetch: () => Promise<ProjectPage | null>;
  onDone: () => void;
  onRequestSection?: PageSectionRequest;
  discussionEntry?: React.ReactNode;
}): React.ReactElement {
  const t = useT();
  const { save } = usePageSave(projectId, path);
  const { createDbTable } = useCreateDbTable(projectId);
  // Cache-shared with the shell's tree rail — no extra request from here.
  const { tree } = useProjectTree(projectId);
  const typeSuggestions = React.useMemo(() => {
    const set = collectTypes(tree?.entries);
    set.add("Page");
    return [...set].sort();
  }, [tree]);
  const [typeMenuOpen, setTypeMenuOpen] = React.useState(false);

  // Draft state comes from the page as mounted (keyed by path upstream);
  // later refetches update the query cache, never this draft. A generated slug
  // title (`untitled-x`, `row-x`) is a fallback, not a name — editStateOf
  // blanks it so the "Untitled" placeholder shows.
  const [initial] = React.useState(() => editStateOf(page));
  const [title, setTitle] = React.useState(initial.title);
  const [typeText, setTypeText] = React.useState(initial.typeText);
  const [tagsText, setTagsText] = React.useState(initial.tagsText);
  const [scalars, setScalars] = React.useState(initial.scalars);
  const [body, setBody] = React.useState(initial.body);
  const [status, setStatus] = React.useState<SaveStatus>("idle");
  // "Saved" is transient chrome — with autosave, saved is the steady state, so
  // announce the transition and then fade back out (unless a newer save or an
  // error replaced it first).
  React.useEffect(() => {
    if (status !== "saved") return;
    const id = setTimeout(
      () => setStatus((s) => (s === "saved" ? "idle" : s)),
      2000,
    );
    return () => clearTimeout(id);
  }, [status]);
  const [conflict, setConflict] = React.useState<{
    currentHash: string | null;
    /** The server's version, loaded on conflict so the banner can diff it
     * against the draft. null while loading. */
    theirs: ProjectPage | null;
  } | null>(null);
  const [reviewOpen, setReviewOpen] = React.useState(false);
  const [loadingLatest, setLoadingLatest] = React.useState(false);
  const conflictRef = React.useRef(conflict);
  conflictRef.current = conflict;
  const reloadingBody = React.useRef(false);
  // Bumped to remount the BlockNote editor with fresh content (conflict revert).
  const [editorNonce, setEditorNonce] = React.useState(0);
  // Undo/redo live inside BlockNote; the editor reports them up so the toolbar
  // can render the two buttons. Null until the body has finished loading — and
  // reset to null on every remount, because a fresh editor starts with an empty
  // history and the old buttons would otherwise stay lit over it.
  const [history, setHistory] = React.useState<BodyEditorHistory | null>(null);

  const hashRef = React.useRef<string | null>(page.hash);
  const observedHash = React.useRef(page.hash);
  const lastSaved = React.useRef({ snapshot: "" });
  // Seed the "last saved" snapshot so the very first debounce is a no-op.
  const currentSnapshot = () =>
    JSON.stringify({ title, typeText, tagsText, scalars, body });
  React.useEffect(() => {
    lastSaved.current.snapshot = JSON.stringify(initial);
    // Only on (re)mount for this page; keyed by path upstream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On conflict, fetch the server's version for the banner diff. If it turns
  // out identical to the draft (e.g. our own write landing twice), there is
  // nothing to resolve — adopt the server hash and dismiss.
  const snapshotRef = React.useRef(currentSnapshot);
  const loadTheirs = React.useCallback(async () => {
    const fresh = await refetch();
    if (!fresh) return;
    const theirState = JSON.stringify(editStateOf(fresh));
    if (theirState === snapshotRef.current()) {
      hashRef.current = fresh.hash;
      lastSaved.current.snapshot = theirState;
      setConflict(null);
      setStatus("saved");
      return;
    }
    setConflict((c) => (c ? { ...c, theirs: fresh } : c));
  }, [refetch]);

  const doSave = React.useCallback(
    async (force: boolean) => {
      // A known external update is reviewed before another autosave. Keep the
      // original hash and draft until the reader chooses which version to use.
      if (reloadingBody.current || (!force && conflictRef.current)) return;
      const snapshot = currentSnapshot();
      if (!force && snapshot === lastSaved.current.snapshot) return;
      setStatus("saving");
      const tags = tagsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const frontmatter = buildFrontmatter(page.frontmatter, title, typeText, tags, scalars);
      try {
        const result = await save({
          frontmatter,
          body,
          expectedHash: force ? undefined : hashRef.current,
        });
        hashRef.current = result.hash;
        lastSaved.current.snapshot = snapshot;
        setStatus("saved");
        setConflict(null);
      } catch (err) {
        if (err instanceof ProjectWriteConflict) {
          // Keep an already-loaded diff on repeat 409s (autosave keeps firing
          // while the banner is open); loadTheirs refreshes it in place.
          setConflict((prev) => ({ currentHash: err.currentHash, theirs: prev?.theirs ?? null }));
          setReviewOpen(true);
          void loadTheirs();
        }
        setStatus("error");
      }
    },
    // currentSnapshot / buildFrontmatter close over the latest state each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [title, typeText, tagsText, scalars, body, save, page.frontmatter, loadTheirs],
  );

  // Refs so queued work reads the freshest closure at run time, not at
  // schedule time.
  const doSaveRef = React.useRef(doSave);
  React.useEffect(() => {
    doSaveRef.current = doSave;
    snapshotRef.current = currentSnapshot;
  });

  // Saves are strictly serialized. Firing a save while one is in flight would
  // send the pre-flight hash — the runtime has already committed the first
  // write, so our own second write 409s and the conflict banner cries "agent"
  // at the user (the round trip to the runtime is often slower than the
  // autosave debounce). Chaining behind the previous save means each save
  // reads the hash its predecessor returned; the snapshot no-op check
  // collapses redundant queued saves.
  const chain = React.useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = React.useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = chain.current.then(() => task());
    chain.current = next.catch(() => undefined);
    return next;
  }, []);
  const queueSave = React.useCallback(
    (force: boolean) => enqueue(() => doSaveRef.current(force)),
    [enqueue],
  );

  const autosave = useDebouncedCallback(() => void queueSave(false), AUTOSAVE_MS);
  React.useEffect(() => {
    // Wait for our own save to settle before comparing hashes: its refetch can
    // arrive before the mutation promise resolves. Old cached data after a save
    // isn't a new external revision either.
    if (status === "saving" || page.hash === observedHash.current) return;
    observedHash.current = page.hash;
    if (page.hash === hashRef.current) return;
    autosave.cancel();
    setConflict({ currentHash: page.hash, theirs: page });
  }, [page, status, autosave.cancel]);
  const touch = () => {
    setStatus("idle");
    autosave.run();
  };
  const flush = () => {
    autosave.cancel();
    void queueSave(false);
  };

  // Leaving edit mode (Done, tree navigation, tab switch) unmounts the editor
  // mid-debounce — flush so the last keystrokes are never dropped.
  React.useEffect(() => () => void queueSave(false), [queueSave]);

  // "Insert table": create the collection, then reference it from this page as
  // a plain link line — the read view renders it as the live grid (page-embeds).
  const [insertOpen, setInsertOpen] = React.useState(false);
  const [insertName, setInsertName] = React.useState("");
  const [insertError, setInsertError] = React.useState<string | null>(null);
  const [inserting, setInserting] = React.useState(false);

  const insertTable = async () => {
    const name = insertName.trim();
    if (!name) return;
    setInsertError(null);
    setInserting(true);
    try {
      let tableId: string;
      try {
        // A database Table (SQLite-backed structured data) — referenced from
        // the page as a `table:` link; the read view renders the live grid.
        ({ id: tableId } = await createDbTable({ title: name }));
      } catch (err) {
        setInsertError(err instanceof Error ? err.message : t("Failed to create table."));
        return;
      }
      const line = `[${name}](table:${tableId})`;
      const trimmed = body.replace(/\n+$/, "");
      const merged = trimmed ? `${trimmed}\n\n${line}\n` : `${line}\n`;
      setBody(merged);
      setEditorNonce((n) => n + 1);
      setHistory(null);
      autosave.cancel();
      // Persist imperatively: the editor remount re-baselines the autosave
      // snapshot (onReady), which would swallow the debounced save of the link.
      // Enqueued like every save so it can't race an in-flight autosave.
      await enqueue(async () => {
        try {
          const tags = tagsText.split(",").map((s) => s.trim()).filter(Boolean);
          const frontmatter = buildFrontmatter(page.frontmatter, title, typeText, tags, scalars);
          const result = await save({ frontmatter, body: merged, expectedHash: hashRef.current });
          hashRef.current = result.hash;
          lastSaved.current.snapshot = JSON.stringify({ title, typeText, tagsText, scalars, body: merged });
          setStatus("saved");
        } catch (err) {
          if (err instanceof ProjectWriteConflict) {
            setConflict((prev) => ({ currentHash: err.currentHash, theirs: prev?.theirs ?? null }));
            void loadTheirs();
          }
          setStatus("error");
        }
      });
      setInsertOpen(false);
    } finally {
      setInserting(false);
    }
  };

  const revertToServer = async () => {
    autosave.cancel();
    setLoadingLatest(true);
    reloadingBody.current = true;
    let applied = false;
    try {
      // Don't let a queued save race the reload or write the previous draft
      // with the newly adopted hash while BlockNote is still parsing it.
      const fresh = await enqueue(refetch);
      if (!fresh) return;
      const next = editStateOf(fresh);
      setTitle(next.title);
      setTypeText(next.typeText);
      setTagsText(next.tagsText);
      setScalars(next.scalars);
      setBody(next.body);
      hashRef.current = fresh.hash;
      observedHash.current = fresh.hash;
      lastSaved.current.snapshot = JSON.stringify(next);
      // Remount BlockNote so it reloads the server's Markdown; its onReady then
      // re-establishes the normalized save baseline.
      setEditorNonce((n) => n + 1);
      setHistory(null);
      setConflict(null);
      setReviewOpen(false);
      setStatus("saved");
      applied = true;
    } finally {
      setLoadingLatest(false);
      // A successful remount clears this in onReady instead.
      if (!applied) reloadingBody.current = false;
    }
  };

  // Git-style banner diff: − lines exist only in the draft, + lines only in
  // the server's version. Recomputed live so it tracks keystrokes made while
  // the banner is open.
  const conflictSegments = React.useMemo(() => {
    if (!conflict?.theirs) return null;
    const lines = diffLines(body, conflict.theirs.body);
    return hasChanges(lines) ? collapseContext(lines) : null;
  }, [conflict, body]);

  // On paper the editor previews the export, so its sheets show what the PDF
  // prints: the type label and property list (PaperType / PaperProperties).
  // The editable property strip moves above the first sheet.
  const paper = readPageFormat(page.frontmatter) !== "continuous";
  const showMetadata = readPageVisibility(page.frontmatter).metadata;
  const printedTags = tagsText.split(",").map((tag) => tag.trim()).filter(Boolean);
  const printedType = typeText.trim() || (typeof page.frontmatter.type === "string" ? page.frontmatter.type : "") || "Page";
  const propertyStrip = showMetadata ? (
    <div className={cn("page-editor-properties flex flex-col gap-0.5", !paper && "mt-4")}>
      {/* The OKF `type` field — how agents, graph filters, and SQL views
          classify this page. Free text with the bundle's existing types as
          suggestions; the value is data, so it stays untranslated. */}
      <PropertyRow label={t("Type")}>
        {/* Custom suggestion menu, NOT a native <datalist> — the browser's
            built-in popup is unstylable and clashes with the borderless
            panel. Options mousedown-select so they beat the input's blur. */}
        <div className="relative min-w-0 flex-1">
          <input
            value={typeText}
            onChange={(e) => {
              setTypeText(e.target.value);
              touch();
            }}
            onFocus={() => setTypeMenuOpen(true)}
            onBlur={() => {
              setTypeMenuOpen(false);
              flush();
            }}
            placeholder="Page"
            className={PROPERTY_INPUT}
          />
          {(() => {
            const query = typeText.trim().toLowerCase();
            const options = typeMenuOpen
              ? typeSuggestions.filter(
                  (v) => v !== typeText && (!query || v.toLowerCase().includes(query)),
                )
              : [];
            return options.length === 0 ? null : (
              <div className="absolute left-0 top-full z-10 mt-1 min-w-44 overflow-hidden rounded-md border bg-popover p-1 shadow-md">
                {options.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onMouseDown={(e) => {
                      // Select before blur closes the menu; keep focus in the input.
                      e.preventDefault();
                      setTypeText(value);
                      touch();
                    }}
                    className="w-full rounded-sm px-2 py-1 text-left text-sm hover:bg-muted"
                  >
                    {value}
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      </PropertyRow>
      <PropertyRow label={t("Tags")} labelTitle={t("Tags (comma-separated)")}>
        <input
          value={tagsText}
          onChange={(e) => {
            setTagsText(e.target.value);
            touch();
          }}
          onBlur={flush}
          placeholder={t("Empty")}
          className={PROPERTY_INPUT}
        />
      </PropertyRow>
      {Object.entries(scalars).map(([key, value]) => (
        <PropertyRow key={key} label={key}>
          <input
            value={value}
            onChange={(e) => {
              setScalars((prev) => ({ ...prev, [key]: e.target.value }));
              touch();
            }}
            onBlur={flush}
            placeholder={t("Empty")}
            className={PROPERTY_INPUT}
          />
        </PropertyRow>
      ))}
      {/* Relations are DERIVED — links in the body (and `relations:` blocks)
          become edges on save — so these rows are read-only navigation, as of
          the last save. Editing a relation = editing the link in the body.
          Shown even when empty: the placeholder teaches that pages can link
          to (and be linked from) each other. */}
      {([
        [t("Links to"), page.outgoing, t("Link to other pages from the body.")],
        [t("Mentioned in"), page.incoming, t("Not mentioned by any page yet.")],
      ] as const).map(([label, edges, emptyHint]) => (
        <PropertyRow key={label} label={label}>
          {edges.length === 0 ? (
            <span className="text-sm text-muted-foreground/50">{emptyHint}</span>
          ) : (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-0.5">
              {edges.map((edge) => (
                <button
                  key={`${edge.rel}:${edge.path}`}
                  type="button"
                  onClick={() => {
                    // Push the pending debounce out before leaving the page.
                    flush();
                    onNavigate(edge.path);
                  }}
                  className="flex max-w-full items-center gap-1 text-sm text-primary hover:underline"
                >
                  <ArrowUpRight className="size-3.5 shrink-0" />
                  <span className="truncate">{edge.title || edge.path}</span>
                </button>
              ))}
            </div>
          )}
        </PropertyRow>
      ))}
    </div>
  ) : null;

  return (
    <div className="relative">
      {/* Editing actions stay available while scrolling, like the read toolbar.
          The exit is a quiet ghost link. The status
          keeps its slot at opacity 0 while idle so fading never shifts the
          button; "saved" quiets back to idle after a beat — with autosave,
          saved is the steady state, so only transitions are announced. */}
      <PageToolbar className="justify-end gap-3">
        {conflict && (
          <div role="status" className="mr-auto flex min-w-0 items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
            <span className="truncate">{t("Page updated")}</span>
            <Button size="sm" variant="outline" className="h-7 shrink-0" disabled={loadingLatest}
              onClick={() => currentSnapshot() === lastSaved.current.snapshot ? void revertToServer() : setReviewOpen(true)}>
              {loadingLatest ? t("Loading…") : currentSnapshot() === lastSaved.current.snapshot ? t("Load latest version") : t("Review changes")}
            </Button>
          </div>
        )}
        {/* Undo / redo. BlockNote binds Mod-z, Shift-Mod-z and Mod-y itself, so
            these buttons are the discoverable half of a feature the keyboard
            already had — and they stay disabled until there is something to
            undo, which is also how the reader learns opening a page is not an
            edit. mousedown is swallowed so the click never pulls the caret out
            of the body: undo with the selection lost lands you somewhere else
            in the document. */}
        <div className="flex items-center gap-0.5">
          {(
            [
              [t("Undo"), Undo2, history?.canUndo ?? false, () => history?.undo()],
              [t("Redo"), Redo2, history?.canRedo ?? false, () => history?.redo()],
            ] as const
          ).map(([label, Icon, enabled, run]) => (
            <Button
              key={label}
              size="icon-sm"
              variant="ghost"
              title={label}
              aria-label={label}
              disabled={!enabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={run}
              className="text-muted-foreground hover:text-foreground"
            >
              <Icon className="size-3.5" />
            </Button>
          ))}
        </div>
        <div
          aria-live="polite"
          className={cn(
            "flex items-center gap-1.5 text-xs transition-opacity duration-500",
            status === "idle" && "opacity-0",
            status === "error" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {status === "saving" ? (
            <>
              <Loader2 className="size-3 animate-spin" />
              {t("Saving…")}
            </>
          ) : status === "error" ? (
            <>
              <AlertTriangle className="size-3" />
              {t("Not saved")}
            </>
          ) : (
            // Rendered for "saved" AND kept during the idle fade-out so the
            // text doesn't blank mid-transition.
            <>
              <Check className="size-3" />
              {t("Saved")}
            </>
          )}
        </div>
        {status === "error" && !conflict && (
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            onClick={() => void queueSave(false)}
          >
            {t("Retry")}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 text-muted-foreground hover:text-foreground"
          onClick={() => void queueSave(false).then(() => {
            if (conflictRef.current && snapshotRef.current() !== lastSaved.current.snapshot) {
              setReviewOpen(true);
              return;
            }
            onDone();
          })}
        >
          <Check className="size-3.5" />
          {t("Done")}
        </Button>
        {discussionEntry}
      </PageToolbar>

      <PageEditorCanvas format={readPageFormat(page.frontmatter)} header={paper ? propertyStrip : null}>

      {conflict && (
        <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{t("This page changed while you were editing — probably an agent.")}</DialogTitle></DialogHeader>
          {conflict.theirs === null ? (
            <p className="text-xs text-muted-foreground">{t("Loading their changes…")}</p>
          ) : conflictSegments ? (
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t("− your draft · + their version")}
              </span>
              <div className="max-h-64 overflow-auto rounded-md border bg-background/80 py-1 font-mono text-xs leading-5">
                {conflictSegments.map((segment, i) =>
                  segment.kind === "skip" ? (
                    <div key={i} className="select-none px-2 text-center text-muted-foreground/70">
                      {t("⋯ {count} unchanged lines", { count: segment.count })}
                    </div>
                  ) : (
                    segment.lines.map((line, j) => (
                      <div
                        key={`${i}:${j}`}
                        className={cn(
                          "whitespace-pre-wrap px-2",
                          line.type === "add" &&
                            "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                          line.type === "del" && "bg-red-500/15 text-red-700 dark:text-red-400",
                        )}
                      >
                        {line.type === "add" ? "+ " : line.type === "del" ? "− " : "  "}
                        {line.text || " "}
                      </div>
                    ))
                  ),
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("Their changes are to the title or properties.")}
            </p>
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={loadingLatest} onClick={() => void revertToServer()}>
              {t("Use their version")}
            </Button>
            <Button size="sm" disabled={loadingLatest || status === "saving"} onClick={() => void queueSave(true)}>
              {t("Keep mine (overwrite)")}
            </Button>
          </div>
        </DialogContent>
        </Dialog>
      )}

      {paper && showMetadata && <div className="paper-document"><PaperType type={printedType} /></div>}
      <PageTitleInput
        aria-label={t("Title")}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          touch();
        }}
        onBlur={flush}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        placeholder={t("Untitled")}
        className="mt-2 block w-full resize-none overflow-hidden bg-transparent text-4xl font-bold tracking-tight outline-none placeholder:text-muted-foreground/40 max-md:text-3xl"
        // Instant-created pages arrive untitled — naming them is the next
        // keystroke, so the title takes focus (Notion's create flow).
        autoFocus={!initial.title}
      />

      {!paper && propertyStrip}
      {/* On paper the sheet shows the properties as the PDF prints them; the
          editable strip sits above the sheet (PageEditorCanvas header). */}
      {paper && showMetadata && <div className="paper-document mt-6">
        <PaperProperties tags={printedTags} properties={Object.entries(scalars)} />
      </div>}

      {/* Body flows straight down the document — BlockNote's own padding and
          background are stripped so blocks align with the title. */}
      <div className="page-editor-body mt-6 min-h-[40vh] [&_.bn-editor]:bg-transparent! [&_.bn-editor]:px-0!">
        <BlockNoteBodyEditor
          key={editorNonce}
          projectId={projectId}
          initialMarkdown={body}
          editable
          paper={readPageFormat(page.frontmatter) !== "continuous"}
          format={readPageFormat(page.frontmatter)}
          onRequestSection={onRequestSection}
          onMarkdownChange={(markdown) => {
            setBody(markdown);
            touch();
          }}
          onHistoryChange={setHistory}
          onReady={(normalized) => {
            // BlockNote's normalized Markdown is the true save baseline — set it
            // so simply opening a page never triggers an autosave.
            setBody(normalized);
            lastSaved.current.snapshot = JSON.stringify({ title, typeText, tagsText, scalars, body: normalized });
            reloadingBody.current = false;
          }}
        />
      </div>

      <button
        type="button"
        onClick={() => {
          setInsertName("");
          setInsertError(null);
          setInsertOpen(true);
        }}
        className="mt-1 flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
      >
        <TablesIcon className="size-4" />
        {t("Insert table")}
      </button>

      <Dialog open={insertOpen} onOpenChange={setInsertOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Insert table")}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3 px-5 py-3">
            <Input
              autoFocus
              placeholder={t("Table name")}
              value={insertName}
              onChange={(e) => setInsertName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void insertTable();
              }}
            />
            <p className="text-xs text-muted-foreground">
              {t("The table appears right here in the page — and in the project tree.")}
            </p>
            {insertError && <p className="text-sm text-destructive">{insertError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setInsertOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button onClick={() => void insertTable()} disabled={inserting || !insertName.trim()}>
              {inserting ? t("Creating…") : t("Create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* (The old bottom "Links" section is gone — relations live in the
          properties panel as リンク先 / 参照元 rows.) */}
      </PageEditorCanvas>
    </div>
  );
}

export function ProjectPageEditor({
  projectId,
  path,
  canWrite,
  canManage = false,
  onDeleted,
  discussionAnchor,
  onNavigate,
}: {
  projectId: string;
  path: string;
  canWrite: boolean;
  /** Shows the publish-to-web control (docs/public-pages.md) on the read view. */
  canManage?: boolean;
  /**
   * Where the reader goes once this page is deleted — the surface they are on
   * stops existing, so the host names the way out. Its absence is also the
   * gate: a host with nowhere to send them (the Overview, showing the intro
   * page) gets no delete action.
   */
  onDeleted?: () => void;
  /**
   * Which channel the discussion toggle opens. Defaults to the page's own
   * (`page` anchor); the Overview overrides it with the project channel, and
   * `null` hides the toggle entirely.
   */
  discussionAnchor?: { kind: string; ref: string; label?: string | null } | null;
  onNavigate: (path: string) => void;
}): React.ReactElement {
  const t = useT();
  const api = useWorkspaceApi();
  const { page, loading, error, refetch } = useProjectPage(projectId, path, { pollMs: PROJECT_VIEW_POLL_MS });
  const { save: saveDisplay } = usePageSave(projectId, path);
  const [savingDisplay, setSavingDisplay] = React.useState(false);
  const displaySaveInFlight = React.useRef(false);
  // A display change writes the original body and uses the same optimistic
  // concurrency check as the format dialog. Never overwrite an agent's edit.
  const saveFrontmatter = async (frontmatter: Record<string, unknown>, failure: string) => {
    if (!page || !canWrite || displaySaveInFlight.current) return;
    displaySaveInFlight.current = true;
    setSavingDisplay(true);
    try {
      await saveDisplay({ frontmatter, body: page.body, expectedHash: page.hash });
    } catch (error) {
      toast.error(error instanceof ProjectWriteConflict
        ? t("This page changed. Review the latest version, then try again.")
        : failure);
    } finally {
      await refetch();
      displaySaveInFlight.current = false;
      setSavingDisplay(false);
    }
  };
  const changeVisibility = (setting: keyof PageVisibility, checked: boolean) => {
    if (!page) return;
    void saveFrontmatter(
      withPageVisibility(page.frontmatter, { [setting]: checked }),
      t("Could not save the page display settings. Try again."),
    );
  };
  const changePin = (checked: boolean) => {
    if (!page) return;
    void saveFrontmatter(withPagePinned(page.frontmatter, checked), t("Could not change the pin. Try again."));
  };
  // Read-first (agent-main): pages open as rendered documents with live table
  // embeds; editing is one click away. null = "not chosen yet" — a brand-new
  // untitled page skips straight into the editor.
  const [editingOverride, setEditingOverride] = React.useState<boolean | null>(null);
  React.useEffect(() => setEditingOverride(null), [path]);
  const [formatOpen, setFormatOpen] = React.useState(false);
  const [exportRequested, setExportRequested] = React.useState<"pdf" | "html" | null>(null);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  React.useEffect(() => { setFormatOpen(false); setExportRequested(null); setHistoryOpen(false); }, [path]);
  React.useEffect(() => { if (error) setExportRequested(null); }, [error]);
  const { deletePage, deleting } = useDeletePage(projectId);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  // The discussion channel this surface opens (docs/plans/artifact-discussion.md):
  // the page's own by default, the project channel when the Overview hosts us.
  // Individual pages start with the sidebar open; the toolbar can reopen it.
  // The panel docks beside the page scroller and can be detached from there.
  const anchor =
    discussionAnchor === undefined
      ? { kind: "page", ref: path, label: page?.title ?? null }
      : discussionAnchor;
  // Hide the discussion entry point until the artifact has loaded.
  const {
    entry: discussionEntry,
    window: discussionWindow,
    addSelection,
  } = useAnchorDiscussionDock({ projectId, anchor, hidden: loading || Boolean(error), entry: { sidebar: true } });
  const addPageSelection = React.useCallback((text: string, position?: SelectionPosition, agent?: SelectionAgent) => {
    addSelection?.({ text, position, title: page?.title || t("Untitled"), path }, agent);
  }, [addSelection, page?.title, path, t]);
  const onAddSelection = addSelection && !exportRequested ? addPageSelection : null;
  const download = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => download.current?.abort(), [path]);

  if (isHtmlPagePath(path)) {
    if (error) return <LoadErrorPane message={error} onRetry={() => void refetch()} />;
    if (loading || !page) return <Skeleton className="m-4 h-64" />;
    // Plain HTML files written before the sheet format retain their original viewer.
    if (!page.sheets?.length) return <ProjectAssetViewer projectId={projectId} path={path} />;
    const downloadHtml = async () => {
      const controller = new AbortController();
      download.current = controller;
      setExportRequested("html");
      try {
        await saveWidgetExport({ projectId, path, title: page.title, tables: pageTables(page) }, api, controller.signal);
      } catch {
        if (!controller.signal.aborted) toast.error(t("Could not download this file."));
      } finally {
        if (!controller.signal.aborted) setExportRequested(null);
      }
    };
    return <>
      <HtmlPageViewer key={path} page={page}
        onQuote={onAddSelection ? (text, id) => onAddSelection(text, { kind: "section", heading: id }) : undefined}
        actions={<>
          <PageHistoryButton onClick={() => setHistoryOpen(true)} />
          <PageMenu onDownloadHtml={downloadHtml} exporting={exportRequested}
            pin={canWrite ? { checked: readPagePinned(page.frontmatter), locked: savingDisplay, onChange: changePin } : undefined}
            onDelete={canWrite && onDeleted ? () => setConfirmDelete(true) : undefined} />
          {discussionEntry}
        </>} />
      <PageHistorySheet projectId={projectId} path={path} open={historyOpen} onOpenChange={setHistoryOpen}
        canWrite={canWrite} currentHash={page.hash} />
      {canWrite && onDeleted && <DeletePageDialog label={page.title} open={confirmDelete} onOpenChange={setConfirmDelete}
        deleting={deleting} onDelete={() => { void deletePage(path).then(() => onDeleted()).catch(() => setConfirmDelete(false)); }} />}
      {discussionWindow}
    </>;
  }

  if (!canWrite) {
    return (
      <div className="relative">
        <PageToolbar>
          <div className="flex items-center gap-2">
            {page && <PageHistoryButton onClick={() => setHistoryOpen(true)} />}
            {page && <PageMenu onExportPdf={() => setExportRequested("pdf")} onDownloadHtml={() => setExportRequested("html")} exporting={exportRequested} />}
          </div>
          {discussionEntry}
        </PageToolbar>
        <PageSelectionAction key={path} projectId={projectId} onAdd={onAddSelection} format={readPageFormat(page?.frontmatter ?? {})}>
          <ProjectFindContent toolbarOffset><ProjectPageView projectId={projectId} path={path} onNavigate={onNavigate} exportRequested={exportRequested} onExportFinished={() => setExportRequested(null)} /></ProjectFindContent>
        </PageSelectionAction>
        {page && <PageHistorySheet projectId={projectId} path={path} open={historyOpen} onOpenChange={setHistoryOpen} canWrite={false} currentHash={page.hash} />}
        {discussionWindow}
      </div>
    );
  }
  // Error must render its own state — falling through to the skeleton (as this
  // did before) left a failed load spinning forever with no way to retry.
  if (error) {
    return <LoadErrorPane message={error} onRetry={() => void refetch()} />;
  }
  if (loading || !page) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  // What the page calls itself, by the same rule its heading follows — a
  // generated title is an implementation detail, not a name to confirm against.
  const pageLabel = !page.title || isGeneratedTitle(page.title) ? t("Untitled") : page.title;
  const editing =
    editingOverride ?? ((!page.title || isGeneratedTitle(page.title)) && !page.body.trim());
  if (!editing) {
    const format = PAGE_FORMATS.find((preset) => preset.id === readPageFormat(page.frontmatter))!;
    const formatLabel = format.id === "continuous" ? null : t("Document · A4");
    return (
      <div className="relative">
        <PageToolbar>
          <div className="flex min-w-0 items-center gap-2 @max-[32rem]/page-toolbar:gap-1">
            {canManage && <PagePublishControl projectId={projectId} path={path} />}
            <Tooltip>
              <TooltipTrigger render={
                <Button size="icon-sm" variant="outline" aria-label={t("Edit")} disabled={savingDisplay} onClick={() => setEditingOverride(true)}>
                  <Pencil className="size-4" />
                </Button>
              } />
              <TooltipContent side="bottom">{t("Edit")}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger render={
                <Button
                  size={formatLabel ? "sm" : "icon-sm"}
                  className={formatLabel ? "min-w-0 shrink" : undefined}
                  variant="outline"
                  aria-label={`${t("Page format")}: ${t(format.label)}`}
                  data-page-format={format.id}
                  aria-haspopup="dialog"
                  aria-expanded={formatOpen}
                  disabled={savingDisplay}
                  onClick={() => setFormatOpen(true)}
                >
                  <PageFormatIcon className="size-4" />
                  {formatLabel && <span className="truncate">{formatLabel}</span>}
                </Button>
              } />
              <TooltipContent side="bottom" className="flex-col items-start gap-0.5">
                <span>{t("Page format")}</span>
                <span className="opacity-70">{t(format.label)}</span>
              </TooltipContent>
            </Tooltip>
            <PageHistoryButton onClick={() => setHistoryOpen(true)} />
            <PageMenu className="shrink-0" onDelete={onDeleted ? () => setConfirmDelete(true) : undefined} onExportPdf={() => setExportRequested("pdf")} onDownloadHtml={() => setExportRequested("html")} exporting={exportRequested}
              visibility={{ value: readPageVisibility(page.frontmatter), saving: savingDisplay, onChange: changeVisibility }}
              pin={{ checked: path === INTRO_PAGE_PATH || readPagePinned(page.frontmatter), locked: path === INTRO_PAGE_PATH, onChange: changePin }} />
          </div>
          {discussionEntry}
        </PageToolbar>
        <PageSelectionAction key={path} projectId={projectId} onAdd={onAddSelection} format={readPageFormat(page.frontmatter)}>
          <ProjectFindContent toolbarOffset><ProjectPageView projectId={projectId} path={path} onNavigate={onNavigate} canWrite exportRequested={exportRequested} onExportFinished={() => setExportRequested(null)} /></ProjectFindContent>
        </PageSelectionAction>
        {formatOpen && <PageFormatDialog page={page} onClose={() => setFormatOpen(false)} refetch={refetch} />}
        <PageHistorySheet projectId={projectId} path={path} open={historyOpen} onOpenChange={setHistoryOpen} canWrite currentHash={page.hash} />
        {onDeleted && (
          <DeletePageDialog
            label={pageLabel}
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            deleting={deleting}
            onDelete={() => {
              deletePage(path)
                .then(() => {
                  setConfirmDelete(false);
                  onDeleted();
                })
                .catch(() => setConfirmDelete(false)); // the hook toasts + rolls back
            }}
          />
        )}
        {discussionWindow}
      </div>
    );
  }
  return (
    <>
      <PageSelectionAction key={path} projectId={projectId} onAdd={onAddSelection} format={readPageFormat(page.frontmatter)}><EditorInner
        key={path}
        page={page}
        projectId={projectId}
        path={path}
        onNavigate={onNavigate}
        refetch={refetch}
        onDone={() => setEditingOverride(false)}
        onRequestSection={onAddSelection ?? undefined}
        discussionEntry={discussionEntry}
      /></PageSelectionAction>
      {discussionWindow}
    </>
  );
}
