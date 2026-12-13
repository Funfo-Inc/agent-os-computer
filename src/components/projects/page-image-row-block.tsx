"use client";

import * as React from "react";
import type { BlockNoteEditor } from "@blocknote/core";
import { insertOrUpdateBlockForSlashMenu } from "@blocknote/core/extensions";
import {
  createReactBlockSpec,
  useBlockNoteEditor,
  useComponentsContext,
  useEditorState,
  type DefaultReactSuggestionItem,
} from "@blocknote/react";
import { ChevronLeft, ChevronRight, Columns2, ImagePlus, Ungroup, X } from "lucide-react";
import toast from "react-hot-toast";

import { useT } from "@/lib/i18n";
import {
  IMAGE_ROW_TYPE,
  PAGE_IMAGE_MIN_WIDTH,
  PAGE_IMAGE_ROW_MAX,
  clampImageWidth,
  imageBlockToRowImage,
  parseRowImages,
  rowImageToImageProps,
  serializeRowImages,
  type PageImage,
} from "./page-image-layout";
import { pageImageWidthProps } from "./page-image-view";

/**
 * Images side by side in the Page editor: BlockNote's image block is one image
 * per line, so a row is its own block. It saves as one Markdown line of images
 * (page-image-layout.ts), the form every Page renderer already lays out as a
 * row. Rows come from three places: "Image row" in the slash menu, "Place side
 * by side" on an image's toolbar (merges it with the image next to it), and a
 * line of images an agent wrote.
 */

// The block's own editor type only knows `imageRow`; turning a row back into
// image blocks needs the page schema, which imports this file.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = BlockNoteEditor<any, any, any>;

export const createImageRowBlock = createReactBlockSpec(
  {
    type: IMAGE_ROW_TYPE,
    propSchema: { images: { default: "[]" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => <ImageRow blockId={block.id} images={parseRowImages(block.props.images)} editor={editor as AnyEditor} />,
    // Copy/paste out of the editor: plain images, which paste anywhere.
    toExternalHTML: ({ block }) => (
      <p>
        {parseRowImages(block.props.images).map((image, index) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={index} src={image.src} alt={image.alt} width={image.width ?? undefined} />
        ))}
      </p>
    ),
  },
);

function liveImages(editor: AnyEditor, blockId: string): PageImage[] | null {
  const block = editor.getBlock(blockId);
  return block?.type === IMAGE_ROW_TYPE ? parseRowImages(block.props.images) : null;
}

function writeImages(editor: AnyEditor, blockId: string, images: PageImage[]): void {
  const block = editor.getBlock(blockId);
  if (!block) return;
  if (!images.length) editor.removeBlocks([block]);
  else editor.updateBlock(block, { props: { images: serializeRowImages(images) } });
}

/** Back to one image block per image, in order. Nested blocks follow the last. */
function separateRow(editor: AnyEditor, blockId: string): void {
  const block = editor.getBlock(blockId);
  const images = liveImages(editor, blockId);
  if (!block || !images) return;
  if (!images.length) {
    editor.removeBlocks([block]);
    return;
  }
  editor.replaceBlocks(
    [block],
    images.map((image, index) => ({
      type: "image",
      props: rowImageToImageProps(image),
      ...(index === images.length - 1 && block.children.length ? { children: block.children } : {}),
    })),
  );
}

function hasFiles(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes("Files"));
}

function ImageRow({ blockId, images, editor }: { blockId: string; images: PageImage[]; editor: AnyEditor }) {
  const t = useT();
  const editable = editor.isEditable;
  const rowRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = React.useState<{ id: string; preview: string }[]>([]);
  const [resizing, setResizing] = React.useState<{ index: number; width: number } | null>(null);
  const [dropping, setDropping] = React.useState(false);
  const room = PAGE_IMAGE_ROW_MAX - images.length - uploads.length;

  const addFiles = async (files: File[]) => {
    const pictures = files.filter((file) => file.type.startsWith("image/"));
    const free = PAGE_IMAGE_ROW_MAX - (liveImages(editor, blockId)?.length ?? 0) - uploads.length;
    const accepted = pictures.slice(0, Math.max(0, free));
    if (accepted.length < pictures.length) toast(t("A row holds up to {count} images.", { count: PAGE_IMAGE_ROW_MAX }));
    if (!editor.uploadFile) return;
    const upload = editor.uploadFile;
    await Promise.all(accepted.map(async (file) => {
      const id = `${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(file);
      setUploads((current) => [...current, { id, preview }]);
      try {
        // No block id: a failed upload must not remove the whole row (the
        // page's uploadFile already says why in a toast).
        const src = await upload(file);
        const current = liveImages(editor, blockId);
        if (typeof src === "string" && current) writeImages(editor, blockId, [...current, { src, alt: file.name, width: null }]);
      } catch {
        // Reported by uploadFile.
      } finally {
        setUploads((current) => current.filter((item) => item.id !== id));
        URL.revokeObjectURL(preview);
      }
    }));
  };
  const addFilesRef = React.useRef(addFiles);
  addFilesRef.current = addFiles;

  // Files dropped on the row join it. Native listeners, because ProseMirror's
  // own drop handler (which would insert separate image blocks below) sits on
  // the editor element and React's delegated handlers run after it.
  React.useEffect(() => {
    const row = rowRef.current;
    if (!row || !editable) return;
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setDropping(true);
    };
    const leave = (event: DragEvent) => {
      if (!row.contains(event.relatedTarget as Node | null)) setDropping(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setDropping(false);
      void addFilesRef.current(Array.from(event.dataTransfer?.files ?? []));
    };
    row.addEventListener("dragover", over);
    row.addEventListener("dragleave", leave);
    row.addEventListener("drop", drop);
    return () => {
      row.removeEventListener("dragover", over);
      row.removeEventListener("dragleave", leave);
      row.removeEventListener("drop", drop);
    };
  }, [editable]);

  const update = (change: (current: PageImage[]) => PageImage[]) => {
    const current = liveImages(editor, blockId);
    if (current) writeImages(editor, blockId, change(current));
  };

  const startResize = (index: number, event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    const item = handle.parentElement;
    const row = rowRef.current;
    if (!item || !row) return;
    // The paper canvas is CSS-zoomed: pointer travel is in screen pixels, the
    // width we store is in the page's own.
    const zoom = item.offsetWidth ? item.getBoundingClientRect().width / item.offsetWidth : 1;
    const startX = event.clientX;
    const startWidth = item.offsetWidth;
    const maxWidth = row.clientWidth;
    let width = startWidth;
    handle.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      width = Math.min(maxWidth, Math.max(PAGE_IMAGE_MIN_WIDTH, startWidth + (moveEvent.clientX - startX) / zoom));
      setResizing({ index, width });
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setResizing(null);
      if (width !== startWidth) update((current) => current.map((image, i) => (i === index ? { ...image, width: clampImageWidth(width) } : image)));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const move = (index: number, by: -1 | 1) =>
    update((current) => {
      const next = [...current];
      const target = index + by;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const controlClass =
    "flex size-6 items-center justify-center rounded-md bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80 [&_svg]:pointer-events-none [&_svg]:size-3.5";
  const pillClass =
    "flex h-6 items-center gap-1 rounded-md bg-black/60 px-2 text-[11px] text-white backdrop-blur-sm transition-colors hover:bg-black/80 [&_svg]:pointer-events-none [&_svg]:size-3.5";
  const filled = images.length > 0 || uploads.length > 0;

  return (
    <div className="group/row relative w-full" contentEditable={false}>
      <div ref={rowRef} className="page-image-row my-0!" data-dropping={dropping || undefined}>
        {images.map((image, index) => {
          const width = resizing?.index === index ? resizing.width : image.width;
          return (
            <div key={`${index}:${image.src}`} className="page-image-row-item group/item" {...pageImageWidthProps(width ? Math.round(width) : null)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.src} alt={image.alt} draggable={false} />
              {editable && <>
                <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover/item:opacity-100 focus-within:opacity-100">
                  {index > 0 && <button type="button" className={controlClass} title={t("Move left")} aria-label={t("Move left")} onClick={() => move(index, -1)}><ChevronLeft /></button>}
                  {index < images.length - 1 && <button type="button" className={controlClass} title={t("Move right")} aria-label={t("Move right")} onClick={() => move(index, 1)}><ChevronRight /></button>}
                  <button type="button" className={controlClass} title={t("Remove image")} aria-label={t("Remove image")}
                    onClick={() => update((current) => current.filter((_, i) => i !== index))}><X /></button>
                </div>
                <button type="button" className="page-image-row-handle" title={t("Drag to resize. Double-click to reset.")} aria-label={t("Resize image")}
                  data-active={resizing?.index === index || undefined}
                  onPointerDown={(event) => startResize(index, event)}
                  onDoubleClick={() => update((current) => current.map((item, i) => (i === index ? { ...item, width: null } : item)))} />
              </>}
            </div>
          );
        })}
        {uploads.map((upload) => (
          <div key={upload.id} className="page-image-row-item">
            <div className="bn-file-loading-preview w-full! aspect-[4/3]" style={{ "--page-upload-preview": `url("${upload.preview}")` } as React.CSSProperties} />
          </div>
        ))}
        {/* An empty row is all drop target. Once it has images the row is laid
            out exactly as the page will show it; adding moves to the toolbar. */}
        {editable && !filled && (
          <button type="button" onClick={() => inputRef.current?.click()}
            className="flex min-h-28 flex-1 flex-col items-center justify-center gap-1.5 rounded-md border border-dashed text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground [&_svg]:pointer-events-none">
            <ImagePlus className="size-5" />
            {t("Add images side by side")}
          </button>
        )}
      </div>
      {editable && filled && (
        <div className="absolute left-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
          {room > 0 && <button type="button" className={pillClass} onClick={() => inputRef.current?.click()}><ImagePlus />{t("Add")}</button>}
          {images.length > 1 && <button type="button" className={pillClass} onClick={() => separateRow(editor, blockId)}><Ungroup />{t("Separate images")}</button>}
        </div>
      )}
      {editable && <input ref={inputRef} type="file" accept="image/*" multiple hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void addFiles(files);
        }} />}
    </div>
  );
}

// ---- Making a row out of images already on the page ---------------------------------

type Neighbor = { blockId: string; neighborId: string; side: "before" | "after" };

function joinable(block: { type: string; props: Record<string, unknown> } | undefined, adding: number): boolean {
  if (!block) return false;
  if (block.type === "image") return Boolean(block.props.url) && block.props.showPreview !== false;
  if (block.type === IMAGE_ROW_TYPE) return parseRowImages(block.props.images).length + adding <= PAGE_IMAGE_ROW_MAX;
  return false;
}

/** Merge an image with the image (or row) right after it — or, failing that,
 * right before it — into one row. */
function placeSideBySide(editor: AnyEditor, { blockId, neighborId, side }: Neighbor): void {
  const block = editor.getBlock(blockId);
  const neighbor = editor.getBlock(neighborId);
  if (!block || !neighbor) return;
  const own = imageBlockToRowImage(block.props);
  if (!own) return;
  const theirs = neighbor.type === IMAGE_ROW_TYPE
    ? parseRowImages(neighbor.props.images)
    : [imageBlockToRowImage(neighbor.props)].filter((image): image is PageImage => image !== null);
  const images = side === "after" ? [own, ...theirs] : [...theirs, own];
  const first = side === "after" ? block : neighbor;
  const second = side === "after" ? neighbor : block;
  const children = [...first.children, ...second.children];
  editor.replaceBlocks([first, second], [{ type: IMAGE_ROW_TYPE, props: { images: serializeRowImages(images) }, ...(children.length ? { children } : {}) }]);
}

/** "Place side by side" on an image's toolbar — shown only when the block
 * next to it is an image (or a row with room) to join. */
export function ImageSideBySideButton() {
  const t = useT();
  const Components = useComponentsContext()!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editor = useBlockNoteEditor<any, any, any>() as AnyEditor;
  const target = useEditorState({
    editor,
    selector: ({ editor: current }): Neighbor | undefined => {
      if (!current.isEditable) return undefined;
      const blocks = current.getSelection()?.blocks ?? [current.getTextCursorPosition().block];
      if (blocks.length !== 1) return undefined;
      const block = blocks[0];
      if (block.type !== "image" || !block.props.url) return undefined;
      const next = current.getNextBlock(block);
      if (joinable(next, 1)) return { blockId: block.id, neighborId: next!.id, side: "after" };
      const previous = current.getPrevBlock(block);
      if (joinable(previous, 1)) return { blockId: block.id, neighborId: previous!.id, side: "before" };
      return undefined;
    },
  });
  if (!target) return null;
  const label = t("Place side by side");
  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      label={label}
      mainTooltip={label}
      secondaryTooltip={target.side === "after" ? t("Joins the image below") : t("Joins the image above")}
      icon={<Columns2 className="size-4" />}
      onClick={() => {
        editor.focus();
        placeSideBySide(editor, target);
      }}
    />
  );
}

/** The slash-menu entry, listed with BlockNote's own Image. */
export function imageRowSlashItem(editor: AnyEditor, t: ReturnType<typeof useT>, group: string | undefined): DefaultReactSuggestionItem {
  return {
    title: t("Image row"),
    subtext: t("Up to {count} images side by side", { count: PAGE_IMAGE_ROW_MAX }),
    aliases: ["images", "gallery", "columns", "side by side", "row", "画像", "横並び", "图片", "并排"],
    group,
    icon: <Columns2 size={18} />,
    onItemClick: () => {
      insertOrUpdateBlockForSlashMenu(editor, { type: IMAGE_ROW_TYPE, props: { images: "[]" } });
    },
  };
}
