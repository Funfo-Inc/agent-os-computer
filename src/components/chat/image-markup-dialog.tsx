"use client";

import { Eraser, Loader2, Undo2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  drawStrokes,
  exportScale,
  strokeWidthFor,
  toPicturePoint,
  type MarkupStroke,
} from "@/lib/chat/image-markup-geometry";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The picture to draw on: bytes already in hand, or a same-origin URL for them. */
export type ImageMarkupSource = { blob: Blob } | { url: string };

export type ImageMarkupResult = {
  /** The picture with the marks on it: what the person and a vision model see. */
  marked: Blob;
  /**
   * Only the marks, transparent, exactly the original's size. Null for a
   * picture too large for a canvas, which gets a marked-up copy and no more.
   */
  marks: Blob | null;
  /** Kept so the marks can be changed again before the message is sent. */
  strokes: MarkupStroke[];
  /** The original's bytes, as loaded. */
  original: Blob;
};

type Picture = {
  element: HTMLImageElement;
  url: string;
  blob: Blob;
  width: number;
  height: number;
};

const COLORS = [
  { value: "#ef4444", label: "Red" },
  { value: "#facc15", label: "Yellow" },
  { value: "#22c55e", label: "Green" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#ffffff", label: "White" },
  { value: "#111111", label: "Black" },
] as const;

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("canvas export failed"))),
      type,
      quality,
    );
  });
}

/** The two files a mark-up makes, drawn at the picture's own size. */
async function renderMarkup(
  picture: Picture,
  strokes: readonly MarkupStroke[],
  markedMimeType: string,
): Promise<{ marked: Blob; marks: Blob | null }> {
  const scale = exportScale(picture);
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const pen = strokeWidthFor(picture);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  const toPicturePixels = () =>
    context.setTransform(width / picture.width, 0, 0, height / picture.height, 0, 0);

  context.drawImage(picture.element, 0, 0, width, height);
  toPicturePixels();
  drawStrokes(context, strokes, pen);
  const marked = await canvasBlob(canvas, markedMimeType, 0.92);
  if (scale < 1) return { marked, marks: null };

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  toPicturePixels();
  drawStrokes(context, strokes, pen);
  return { marked, marks: await canvasBlob(canvas, "image/png") };
}

/**
 * Draw on a picture: a pen in six colors, undo, clear. The result is handed
 * back as files; what becomes of them (a chip in the composer) is the
 * caller's business. Mounted per mark-up, so its state starts fresh.
 */
export function ImageMarkupDialog({
  source,
  markedMimeType,
  initialStrokes,
  onDone,
  onAdded,
  onClose,
}: {
  source: ImageMarkupSource;
  /** Format of the marked-up copy: JPEG for a photo, PNG otherwise. */
  markedMimeType: string;
  initialStrokes?: MarkupStroke[];
  onDone: (result: ImageMarkupResult) => void;
  /** Focus the message box after the dialog has released its focus trap. */
  onAdded: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [picture, setPicture] = React.useState<Picture | null>(null);
  const [failed, setFailed] = React.useState<"load" | "save" | null>(null);
  const [strokes, setStrokes] = React.useState<MarkupStroke[]>(initialStrokes ?? []);
  const [color, setColor] = React.useState<string>(COLORS[0].value);
  const [busy, setBusy] = React.useState(false);
  const [displaySize, setDisplaySize] = React.useState({ width: 0, height: 0 });
  const colorGroupId = React.useId();
  const addedRef = React.useRef(false);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const activeRef = React.useRef<MarkupStroke | null>(null);
  const frameRef = React.useRef<number | null>(null);
  const strokesRef = React.useRef(strokes);

  React.useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    (async () => {
      try {
        let blob: Blob;
        if ("blob" in source) {
          blob = source.blob;
        } else {
          const response = await fetch(source.url, { credentials: "same-origin" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          blob = await response.blob();
        }
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        const element = new Image();
        element.src = url;
        await element.decode();
        if (cancelled) return;
        setPicture({
          element,
          url,
          blob,
          width: element.naturalWidth,
          height: element.naturalHeight,
        });
      } catch {
        if (!cancelled) setFailed("load");
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);

  // Let the image size the dialog, then match its displayed bounds exactly.
  // A fixed-height stage leaves empty bands around landscape pictures.
  const observerRef = React.useRef<ResizeObserver | null>(null);
  const measurePicture = React.useCallback((node: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!node) return;
    const read = () => setDisplaySize({ width: node.clientWidth, height: node.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    observerRef.current = new ResizeObserver(read);
    observerRef.current.observe(node);
  }, []);

  const redraw = React.useCallback(() => {
    frameRef.current = null;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !picture) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(canvas.width / picture.width, 0, 0, canvas.height / picture.height, 0, 0);
    const active = activeRef.current;
    drawStrokes(
      context,
      active ? [...strokesRef.current, active] : strokesRef.current,
      strokeWidthFor(picture),
    );
  }, [picture]);

  const scheduleRedraw = React.useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(redraw);
  }, [redraw]);

  React.useLayoutEffect(() => {
    strokesRef.current = strokes;
    const canvas = canvasRef.current;
    if (!canvas || displaySize.width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(displaySize.width * ratio);
    const height = Math.round(displaySize.height * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    redraw();
  }, [displaySize.height, displaySize.width, redraw, strokes]);

  React.useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!picture || busy || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    // Capture keeps the stroke going when the pointer leaves the picture.
    // Without it (a pointer the browser no longer tracks) the stroke simply
    // ends at the edge, which is no reason to refuse to draw.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* draw without capture */
    }
    const box = event.currentTarget.getBoundingClientRect();
    activeRef.current = { color, points: [...toPicturePoint(event, box, picture)] };
    scheduleRedraw();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeRef.current;
    if (!active || !picture) return;
    const box = event.currentTarget.getBoundingClientRect();
    // A fast stroke arrives as one event carrying several positions; using
    // only the last would cut the curve's corners.
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const position of coalesced.length > 0 ? coalesced : [event.nativeEvent]) {
      const [x, y] = toPicturePoint(position, box, picture);
      const count = active.points.length;
      if (active.points[count - 2] === x && active.points[count - 1] === y) continue;
      active.points.push(x, y);
    }
    scheduleRedraw();
  };

  const finishStroke = () => {
    const active = activeRef.current;
    if (!active) return;
    activeRef.current = null;
    setStrokes((all) => [...all, active]);
  };

  const undo = () => setStrokes((all) => all.slice(0, -1));

  const add = async () => {
    if (!picture || strokes.length === 0 || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const files = await renderMarkup(picture, strokes, markedMimeType);
      addedRef.current = true;
      onDone({ ...files, strokes, original: picture.blob });
    } catch {
      addedRef.current = false;
      setFailed("save");
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="w-[calc(100%-1.5rem)] max-w-4xl gap-0 p-0 [&>[data-slot=dialog-close]]:right-2 [&>[data-slot=dialog-close]]:top-2 [&>[data-slot=dialog-close]]:size-11"
        showCloseButton
        finalFocus={() => {
          if (!addedRef.current) return true;
          onAdded();
          return false;
        }}
        onKeyDown={(event) => {
          if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          if (!busy) undo();
        }}
      >
        <DialogHeader className="border-b pb-4 pr-16">
          <DialogTitle className="truncate text-sm font-medium">
            {t("Mark up image")}
          </DialogTitle>
          <DialogDescription>
            {t("Circle or draw on what you mean, then describe the change in your message.")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 items-center justify-center bg-muted/40 p-3 sm:p-4">
          {picture ? (
            <div
              ref={measurePicture}
              className="relative min-w-0 max-w-full overflow-hidden rounded-md shadow-sm ring-1 ring-border"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={picture.url}
                alt=""
                draggable={false}
                width={picture.width}
                height={picture.height}
                className="block h-auto max-h-[60svh] w-auto max-w-full select-none sm:max-h-[65svh]"
              />
              <canvas
                ref={canvasRef}
                aria-label={t("Drawing area")}
                className="absolute inset-0 size-full cursor-crosshair touch-none"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                onLostPointerCapture={finishStroke}
              />
            </div>
          ) : failed === "load" ? (
            <p role="alert" className="py-16 text-sm text-muted-foreground">
              {t("This image couldn't be opened for marking up.")}
            </p>
          ) : (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>
        <div className="flex flex-col items-center gap-1 border-t px-3 py-2 sm:flex-row sm:justify-between sm:px-4">
          <div className="flex items-center" role="radiogroup" aria-label={t("Color")}>
            {COLORS.map((option) => (
              <label
                key={option.value}
                title={t(option.label)}
                className={cn(
                  "flex size-11 items-center justify-center rounded-lg hover:bg-muted",
                  busy ? "cursor-default opacity-50" : "cursor-pointer",
                )}
              >
                <input
                  type="radio"
                  name={colorGroupId}
                  value={option.value}
                  checked={color === option.value}
                  aria-label={t(option.label)}
                  disabled={busy}
                  onChange={() => setColor(option.value)}
                  className="peer sr-only"
                />
                <span
                  className="size-6 rounded-full border border-border transition-shadow peer-checked:ring-2 peer-checked:ring-foreground peer-checked:ring-offset-2 peer-checked:ring-offset-popover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-ring"
                  style={{ backgroundColor: option.value }}
                />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-11 px-3"
              disabled={strokes.length === 0 || busy}
              onClick={undo}
            >
              <Undo2 />
              {t("Undo")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-11 px-3"
              disabled={strokes.length === 0 || busy}
              onClick={() => setStrokes([])}
            >
              <Eraser />
              {t("Clear")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t px-4 py-3">
          {failed === "save" ? (
            <p role="alert" className="mr-auto text-xs text-destructive">
              {t("Couldn't save your marks. Try again.")}
            </p>
          ) : null}
          <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
            <Button
              size="sm"
              className="h-11 px-4"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              {t("Cancel")}
            </Button>
            <Button
              size="sm"
              className="h-11 flex-1 px-4 sm:flex-none"
              disabled={!picture || strokes.length === 0 || busy}
              onClick={add}
            >
              {busy ? <Loader2 className="animate-spin" /> : null}
              {t("Add to message")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
