"use client";

/**
 * Shared visual chrome for "file card" attachments — the rich card we
 * render whenever an attachment shows up inside a chat bubble. Two
 * consumers right now:
 *
 *   - `agent-os-copilot-assistant-message.tsx` — workspace path references
 *     the agent mentions inline (e.g. `outputs/foo.csv`).
 *
 *   - `agent-os-copilot-user-message.tsx` — `AgentOsDocumentChip`, the chip
 *     that renders a user-uploaded document attachment.
 *
 * Both surfaces want the same kind→icon, kind→label, kind→tint mapping
 * so the file types feel consistent across the message stream. Keeping
 * the mapping here (rather than re-declared in each consumer) means we
 * have a single place to add new kinds.
 */
import {
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
} from "lucide-react";
import * as React from "react";

import type { RendererKind } from "@/components/workspace-preview/dispatch";

export const KIND_ICON: Record<
  RendererKind,
  React.ComponentType<{ className?: string }>
> = {
  pdf: FileText,
  // Slide decks and legacy .doc/.odt/.rtf share one renderer kind (all are
  // converted to PDF for preview), so the card stays deliberately generic —
  // calling a .doc a "Presentation" would be worse than calling a deck a
  // document. The extension badge on the card says which it actually is.
  "office-pdf": FileText,
  docx: FileText,
  sheet: FileSpreadsheet,
  markdown: FileText,
  html: FileCode,
  code: FileCode,
  image: FileImage,
  video: FileVideo,
  audio: FileAudio,
  fallback: FileText,
};

/** Pre-`useT` English keys. Consumers should run these through `useT()`
 *  before display so Japanese / Chinese translations kick in. */
export const KIND_LABEL: Record<RendererKind, string> = {
  pdf: "PDF",
  "office-pdf": "Document",
  docx: "Document",
  sheet: "Table",
  markdown: "Markdown",
  html: "HTML",
  code: "Code",
  image: "Image",
  video: "Video",
  audio: "Audio",
  fallback: "File",
};

/**
 * Tint hue per kind. Applied to the thumbnail background + icon
 * foreground via the `--agent-os-file-card-tint` CSS custom property so
 * the card stylesheet only has one rule set to maintain.
 *
 * Falls back to a slate tint for unknown formats so we never end up
 * with a literally-uncolored thumbnail.
 */
export const KIND_TINT_VAR: Record<RendererKind, string> = {
  pdf: "var(--agent-os-tint-red, oklch(0.65 0.18 27))",
  "office-pdf": "var(--agent-os-tint-orange, oklch(0.68 0.18 45))",
  docx: "var(--agent-os-tint-blue, oklch(0.6 0.16 245))",
  sheet: "var(--agent-os-tint-green, oklch(0.6 0.16 145))",
  markdown: "var(--agent-os-tint-amber, oklch(0.7 0.16 75))",
  html: "var(--agent-os-tint-orange, oklch(0.68 0.18 45))",
  code: "var(--agent-os-tint-blue, oklch(0.6 0.16 245))",
  image: "var(--agent-os-tint-violet, oklch(0.65 0.18 305))",
  video: "var(--agent-os-tint-blue, oklch(0.6 0.16 245))",
  audio: "var(--agent-os-tint-pink, oklch(0.7 0.18 0))",
  fallback: "var(--agent-os-tint-slate, oklch(0.6 0.05 240))",
};

/** Uppercased extension (no leading dot), or empty string. */
export function fileExtensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toUpperCase();
}

/**
 * Build the `Table · CSV` style subtitle used in the second line of a
 * file card. Drops the extension half when it's redundant (e.g. when
 * the kind label *is* the extension — PDF / Markdown).
 */
export function fileCardSubtitle(opts: {
  t: (s: string) => string;
  kind: RendererKind;
  extensionUpper: string;
}): string {
  const ext = opts.extensionUpper;
  // `.txt`/`.log` route to the code RENDERER (monospace preview is right for
  // them), but labelling them "Code" reads wrong for prose files — a story or
  // a log is not code. Label them plain "Text" while keeping the renderer.
  const label =
    opts.kind === "code" && (ext === "TXT" || ext === "LOG")
      ? opts.t("Text")
      : opts.t(KIND_LABEL[opts.kind]);
  if (!ext || ext === label.toUpperCase()) return label;
  return `${label} · ${ext}`;
}
