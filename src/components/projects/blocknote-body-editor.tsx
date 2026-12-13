"use client";

import "@blocknote/mantine/style.css";
import "./page-image-upload.css";
import "./page-images.css";

import * as React from "react";
import type { PartialBlock } from "@blocknote/core";
import * as blockNoteLocales from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import {
  FormattingToolbar,
  FormattingToolbarController,
  getFormattingToolbarItems,
  useCreateBlockNote,
} from "@blocknote/react";

import toast from "react-hot-toast";

import { uploadAttachmentDirect } from "@/components/chat/attachment-upload";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { MAX_CHAT_ATTACHMENT_BYTES } from "@/lib/chat/attachment-limits";
import { useLocale, useT } from "@/lib/i18n";
import { MAX_PROJECT_ASSET_BYTES } from "@/lib/projects/project-assets";
import { PageAgentMenu, type PageSectionRequest } from "./page-agent-menu";
import { pageEditorSchema, PageEmbedContext, type PageBlock } from "./page-embed-block";
import { decodePageEmbeds, encodePageEmbeds } from "./page-embed-blocks";
import { decodePageFigures, encodePageFigures } from "./page-figure-blocks";
import { embedLabel, isEditorLinkHref, videoEmbedTarget } from "./page-embeds";
import type { PageFormat } from "./page-format";
import { PageSlashMenu } from "./page-slash-menu";

import { historyState, loadBlocksWithoutHistory, type HistoryState } from "./blocknote-history";
import { decodeEmptyParagraphs, encodeEmptyParagraphs } from "./blank-paragraphs";
import {
  applyStoredImageLayout,
  extractImageRows,
  prepareImageLayoutForExport,
  restoreImageRowLines,
} from "./page-image-layout";
import { ImageSideBySideButton } from "./page-image-row-block";
import {
  pageImageAssetPath,
  projectImageSrc,
  toDisplayMarkdown,
  toStoredMarkdown,
} from "./project-markdown";

/**
 * BlockNote body editor (projects-ui.md §3.4 / projects.md §10.6d), client-only
 * (dynamic-imported with `ssr:false` by the parent). Markdown stays canonical on
 * disk: the body is parsed from Markdown on mount and exported to Markdown via
 * `blocksToMarkdownLossy` on every change, preserving deliberate blank paragraphs
 * as Markdown space entities. BlockNote's default block set is the
 * GFM-round-trippable palette, verified stable by scripts/test-blocknote-roundtrip.
 *
 * BlockNote normalizes on load (e.g. `-` bullets → `*`), so it reports the
 * normalized Markdown via `onReady` — the parent uses that as the save baseline
 * so simply opening a page never triggers a spurious autosave. `onChange` fires
 * only for real edits (guarded until the initial load settles).
 *
 * IME (Japanese/Chinese composition) is handled by BlockNote/ProseMirror
 * natively; it is the one part of the §3.4 ship-gate that requires manual
 * browser QA and cannot be checked headlessly.
 */

/** The undo/redo state and commands the parent's toolbar drives its buttons from. */
export type BodyEditorHistory = HistoryState & {
  undo: () => void;
  redo: () => void;
};

/** Track the app's dark class so the canvas-adjacent editor matches the theme. */
function useIsDark(): boolean {
  const [dark, setDark] = React.useState(false);
  React.useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains("dark"));
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export function BlockNoteBodyEditor({
  projectId,
  initialMarkdown,
  editable,
  paper = false,
  onMarkdownChange,
  onReady,
  onHistoryChange,
  onRequestSection,
  format = "continuous",
}: {
  /** Whose bundle the body's relative image paths belong to. BlockNote draws
   * its own `<img>`, so those paths are resolved on the way in and put back on
   * the way out — the parent only ever sees bundle-relative Markdown. */
  projectId: string;
  initialMarkdown: string;
  editable: boolean;
  /** Printed sheets stay white in either application theme. */
  paper?: boolean;
  onMarkdownChange: (markdown: string) => void;
  onReady?: (normalizedMarkdown: string) => void;
  /** Fires once the content is loaded and after every edit, so the toolbar's
   * undo/redo buttons enable and disable in step with the keyboard. */
  onHistoryChange?: (history: BodyEditorHistory) => void;
  onRequestSection?: PageSectionRequest;
  format?: PageFormat;
}): React.ReactElement {
  const { locale } = useLocale();
  // BlockNote's own UI strings (slash menu, placeholders, toolbars) come from
  // its bundled dictionaries, not our app dictionary — map the app locale onto
  // the closest BlockNote one. Recreating the editor on a locale switch is
  // fine: the parse-initialMarkdown effect below re-runs against the fresh
  // editor instance.
  const baseDictionary =
    locale === "ja"
      ? blockNoteLocales.ja
      : locale === "zh-CN"
        ? blockNoteLocales.zh
        : blockNoteLocales.en;
  // Dropped, pasted or picked images go into the bundle's `assets/`; BlockNote
  // does nothing with a file at all until it has `uploadFile`. The url it gets
  // back is the display form — `toStoredMarkdown` saves it as `assets/…`.
  // A video goes to Drive instead (too big for the bundle), and what comes
  // back is not a url but the block itself: the Page's own `video:` embed,
  // the same line an agent writes (page-embeds.ts).
  // Read through a ref: the editor is built once per dictionary, and a new
  // fetch identity must not rebuild it (that reloads the body mid-edit).
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const t = useT();
  const agentSections = Boolean(onRequestSection);
  const dictionary = React.useMemo(() => agentSections ? {
    ...baseDictionary,
    placeholders: { ...baseDictionary.placeholders, default: t("Type text, / for styles, @ for agents") },
  } : baseDictionary, [baseDictionary, agentSections, t]);
  const upload = React.useRef({ apiFetch, projectId, workspaceSlug, t });
  upload.current = { apiFetch, projectId, workspaceSlug, t };
  const editorRef = React.useRef<typeof editor | null>(null);
  // blockId → object URL of the file uploading into it, shown blurred under
  // the loading state (page-image-upload.css) so the reader sees what is on
  // its way instead of a bare "Loading...".
  const [uploadPreviews, setUploadPreviews] = React.useState<Record<string, string>>({});
  const editor = useCreateBlockNote(
    {
      dictionary,
      // BlockNote's palette plus project embeds and image rows (page-embed-block.tsx).
      schema: pageEditorSchema,
      // Without this, BlockNote strips every `table:` / `html:` embed down to
      // its label on load, and the next save writes the page without them.
      links: { isValidLink: isEditorLinkHref },
      uploadFile: async (file: File, blockId?: string): Promise<string | PageBlock> => {
        const { apiFetch: fetchApi, projectId: id, workspaceSlug: slug, t: translate } = upload.current;
        const video = isVideoFile(file);
        // The blurred preview is a CSS background, which a video can't be.
        const preview = blockId && !video ? URL.createObjectURL(file) : null;
        if (blockId && preview) setUploadPreviews((current) => ({ ...current, [blockId]: preview }));
        try {
          if (video) {
            if (file.size > MAX_CHAT_ATTACHMENT_BYTES) throw new Error(translate("This video is larger than the 150 MB limit."));
            const uploaded = await uploadAttachmentDirect(fetchApi, file, { context: "page" });
            const href = videoEmbedTarget(uploaded.driveObjectId);
            if (!href) throw new Error(translate("Upload failed"));
            const label = embedLabel(uploaded.filename.replace(/\.[^.]+$/, "")) || translate("Video");
            return { type: "pageEmbed", props: { href, label } };
          }
          const path = pageImageAssetPath(file.name || "image.png", Date.now().toString(36));
          if (!path) throw new Error(translate("Only images and videos can be added to a page."));
          if (file.size > MAX_PROJECT_ASSET_BYTES) throw new Error(translate("This file is larger than the 10 MB limit."));
          const encoded = path.split("/").map(encodeURIComponent).join("/");
          const res = await fetchApi(`/api/projects/${encodeURIComponent(id)}/assets/${encoded}`, {
            method: "PUT",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
          });
          if (!res.ok) throw new Error(`${translate("Upload failed")} (${res.status})`);
          return projectImageSrc(id, path, slug);
        } catch (error) {
          // BlockNote leaves the empty placeholder block behind on a failed
          // upload ("Add image", no reason given). Say why, and take it out.
          toast.error(error instanceof Error ? error.message : translate("Upload failed"));
          const current = editorRef.current;
          if (blockId && current?.getBlock(blockId)) current.removeBlocks([blockId]);
          throw error;
        } finally {
          if (blockId && preview) {
            setUploadPreviews((current) => {
              const next = { ...current };
              delete next[blockId];
              return next;
            });
            URL.revokeObjectURL(preview);
          }
        }
      },
    },
    [dictionary],
  );
  editorRef.current = editor;
  const dark = useIsDark();
  const ready = React.useRef(false);

  // Held in a ref so the load effect below can report without listing the
  // callback among its deps — it must run once per editor, not per render.
  const historyListener = React.useRef(onHistoryChange);
  historyListener.current = onHistoryChange;
  const reportHistory = React.useCallback(() => {
    historyListener.current?.({
      ...historyState(editor),
      undo: () => editor.undo(),
      redo: () => editor.redo(),
    });
  }, [editor]);

  // The body as it is saved: image widths and rows back into Markdown
  // (page-image-layout.ts), embeds back to their links, blank paragraphs kept,
  // srcs bundle-relative again.
  const storedMarkdown = React.useCallback(() => {
    const nonce = Math.random().toString(36).slice(2, 10);
    const { blocks, rows } = prepareImageLayoutForExport(editor.document, nonce);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- placeholder rows are plain default blocks
    const markdown = editor.blocksToMarkdownLossy(encodeEmptyParagraphs(encodePageEmbeds(encodePageFigures(blocks as PageBlock[]))) as any);
    return toStoredMarkdown(projectId, restoreImageRowLines(markdown, rows, nonce), workspaceSlug);
  }, [editor, projectId, workspaceSlug]);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // A line of images would parse as stacked image blocks; it is swapped
        // for a placeholder first and becomes one row block below.
        const extracted = extractImageRows(initialMarkdown || "");
        const blocks = await editor.tryParseMarkdownToBlocks(
          toDisplayMarkdown(projectId, extracted.markdown, workspaceSlug),
        );
        if (cancelled) return;
        const layout = applyStoredImageLayout(
          decodeEmptyParagraphs(blocks as PartialBlock[]),
          extracted,
          (src) => projectImageSrc(projectId, src, workspaceSlug),
        );
        // Deliberately not undoable — see loadBlocksWithoutHistory.
        loadBlocksWithoutHistory(editor, decodePageFigures(decodePageEmbeds(layout as PageBlock[])));
        // Stored form, because the parent uses this as the save baseline: hand
        // it the display form and every page would look dirty on open.
        const normalized = storedMarkdown();
        if (cancelled) return;
        onReady?.(normalized);
        reportHistory();
      } finally {
        ready.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
    // `initialMarkdown` is applied once per mount; the parent remounts (via key)
    // to reload fresh content (e.g. on conflict "use their version").
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const previewRules = Object.entries(uploadPreviews)
    .map(([blockId, url]) => `.page-body-editor [data-id="${CSS.escape(blockId)}"] .bn-file-loading-preview{--page-upload-preview:url("${url}")}`)
    .join("\n");

  return (
    <div
      className="page-body-editor"
      style={{ display: "contents", "--page-upload-label": JSON.stringify(t("Uploading…")) } as React.CSSProperties}
    >
    {previewRules && <style>{previewRules}</style>}
    <PageEmbedContext.Provider value={{ projectId, editable }}>
    <BlockNoteView
      editor={editor}
      editable={editable}
      theme={dark && !paper ? "dark" : "light"}
      slashMenu={false}
      formattingToolbar={false}
      onChange={() => {
        if (!ready.current) return;
        onMarkdownChange(storedMarkdown());
        // Undo and redo are themselves changes, so this covers both directions.
        reportHistory();
      }}
    >
      {editable && <PageSlashMenu editor={editor} projectId={projectId} />}
      <FormattingToolbarController formattingToolbar={PageFormattingToolbar} />
      {editable && onRequestSection && <PageAgentMenu editor={editor} projectId={projectId} format={format} onRequest={onRequestSection} />}
    </BlockNoteView>
    </PageEmbedContext.Provider>
    </div>
  );
}

/** A file the Page plays rather than shows: by type, or by name where the
 * browser reports no type (the same set the chat composer takes). */
function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
}

/** BlockNote's toolbar, plus "Place side by side" next to an image's own buttons. */
function PageFormattingToolbar() {
  return (
    <FormattingToolbar>
      {getFormattingToolbarItems().flatMap((item) =>
        item.key === "filePreviewButton" ? [item, <ImageSideBySideButton key="imageSideBySideButton" />] : [item],
      )}
    </FormattingToolbar>
  );
}
