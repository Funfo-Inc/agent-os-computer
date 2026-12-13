"use client";

import * as React from "react";
import type { Components } from "react-markdown";

import { MarkdownRenderer, markdownComponents } from "@/components/workspace-preview/renderers/markdown";
import { useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";

import { bundleImageTarget, isVideoUrl, rewriteMarkdownImageSrcs } from "./page-embeds";
import { PageVideoPlayer } from "./page-video-player";
import { pageImageWidthProps, pageParagraph } from "./page-image-view";
import { splitImageWidth, withImageWidth } from "./page-image-layout";

/**
 * A Page's Markdown, with bundle-relative images resolved against the
 * Project's asset route.
 *
 * This exists as a component rather than a hook the view remembers to use.
 * Both halves of that arrangement shipped in #658 — the `img` override and a
 * `MarkdownRenderer` that documents "a Project Page passes an `img` that
 * resolves bundle-relative srcs" — and the two were never wired together, so
 * `useProjectMarkdownComponents` sat unused and EVERY Page image stayed broken
 * for two days while both ends looked correct in review. Rendering Page
 * Markdown now goes through one door that carries the resolver with it.
 */
export function ProjectMarkdown({
  projectId,
  text,
}: {
  projectId: string;
  text: string;
}) {
  const workspaceSlug = useWorkspaceSlug();
  const components = React.useMemo<Components>(
    () => ({
      img: ({ src, alt, node: _node, ...rest }) => {
        const sized = typeof src === "string" ? splitImageWidth(src) : { src, width: null };
        // A video the editor saved as an image line plays; an <img> of it is broken.
        if (typeof sized.src === "string" && isVideoUrl(sized.src)) return <PageVideoPlayer src={sized.src} label={alt ?? ""} />;
        const resolved = typeof sized.src === "string" ? projectImageSrc(projectId, sized.src, workspaceSlug) : sized.src;
        // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
        return <img {...rest} {...pageImageWidthProps(sized.width)} src={resolved} alt={alt ?? ""} className="page-image my-3 max-w-full rounded-md" />;
      },
      p: pageParagraph(markdownComponents.p),
    }),
    [projectId, workspaceSlug],
  );
  // Resolved before parsing too, not only in `img`: react-markdown blanks any
  // src whose scheme it doesn't allow, so a `drive:` image would reach the
  // override as "" — the rewrite hands it a same-origin path instead.
  const shown = React.useMemo(() => toDisplayMarkdown(projectId, text, workspaceSlug), [projectId, text, workspaceSlug]);
  return <MarkdownRenderer text={shown} components={components} />;
}

/**
 * The src an `<img>` in a Page should actually fetch. A bundle-relative path
 * (`assets/shot.jpg`) becomes the Project's asset route; anything that
 * addresses itself — an external URL, a `data:` payload — is returned
 * untouched. The route's own base ends in `/assets/`, so a bundle path that
 * starts with `assets/` legitimately doubles it: `/assets/assets/shot.jpg`.
 *
 * Pure and exported so the resolution is tested without a DOM.
 */
export function projectImageSrc(projectId: string, src: string, workspaceSlug = ""): string {
  const driveId = DRIVE_IMAGE_SRC.exec(src.trim())?.[1];
  if (driveId) return workspaceApiPath(workspaceSlug, driveImageUrl(driveId));
  // <img> requests don't go through useWorkspaceApi. Name the current agent
  // computer in the URL instead of relying on the reader's default tenant.
  if (src.startsWith(assetRoutePrefix(projectId)) || DRIVE_PREVIEW_URL.test(src)) {
    return workspaceApiPath(workspaceSlug, src);
  }
  const path = bundleImageTarget(src);
  if (!path) return src;
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return workspaceApiPath(workspaceSlug, `${assetRoutePrefix(projectId)}${encoded}`);
}

/**
 * `drive:<uuid>` — a Drive object embedded by id. It is the reference a
 * discussion attachment hands a mentioned agent (`drive_object_id: …`), so an
 * agent asked to "add this image to the page" writes it that way. The bytes
 * are the attachment's, served by the same session-authed preview endpoint the
 * discussion thumbnails use (a reader in a Project with the file's owner or
 * its agent: lib/chat/attachment-preview-rules.ts). The portable
 * form is still a copy in the bundle's `assets/` — a public page only serves
 * bundle files — but a `drive:` image should not render as a broken one.
 */
const DRIVE_IMAGE_SRC = /^drive:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The route a `drive:` image resolves to — and, in reverse, is stored from. */
const DRIVE_PREVIEW_URL = /^\/api\/chat\/attachments\/([0-9a-f-]{36})\/preview$/i;

function driveImageUrl(id: string): string {
  return `/api/chat/attachments/${id}/preview`;
}

/**
 * Where an image dropped or pasted into the Page editor is stored: the bundle's
 * `assets/`, under its own name plus `stamp`, so a second `image.png` (what
 * every pasted screenshot is called) never overwrites the first. Null for a
 * file the Page could not show — the same gate `projectImageSrc` applies, so
 * whatever is stored here renders.
 */
export function pageImageAssetPath(filename: string, stamp: string): string | null {
  const name = filename.normalize("NFC").trim();
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  const base =
    name
      .slice(0, dot)
      .replace(/[\s/\\:*?"<>|#%]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "image";
  const path = `assets/${base}-${stamp}.${ext}`;
  return bundleImageTarget(path) ? path : null;
}

/** The asset-route prefix this Project's images are served from. */
function assetRoutePrefix(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/assets/`;
}

/**
 * A body prepared for an EDITOR that renders its own images.
 *
 * The view layer resolves srcs at render time and never touches the Markdown,
 * but BlockNote draws the `<img>` itself from the src in the block — so a
 * bundle path has to be resolved before it is parsed, or the editor shows a
 * broken image for a file the view displays fine. Every rewrite here must be
 * undone by {@link toStoredMarkdown} before saving.
 */
export function toDisplayMarkdown(projectId: string, body: string, workspaceSlug = ""): string {
  // A `#width=` is layout, not part of the address: resolve the file, keep the size.
  return rewriteMarkdownImageSrcs(body, (raw) => {
    const { src, width } = splitImageWidth(raw);
    return withImageWidth(projectImageSrc(projectId, src, workspaceSlug), width);
  });
}

/**
 * The inverse: the body as it must be written back to the bundle.
 *
 * Bundle-relative is the canonical form on disk — it is what the view, the
 * public page, and the asset allowlist all read, and it is what keeps a page
 * portable. An absolute route URL that leaked into a saved body would work
 * only for readers of this one deployment, so the editor's export is always
 * put back before it reaches the save path.
 *
 * Only this Project's own prefix is stripped: a link someone deliberately
 * wrote to another Project's asset is left exactly as they wrote it.
 */
export function toStoredMarkdown(projectId: string, body: string, workspaceSlug = ""): string {
  const prefix = assetRoutePrefix(projectId);
  const scopedPrefix = workspaceApiPath(workspaceSlug, prefix);
  const workspacePrefix = workspaceSlug ? `/api/w/${encodeURIComponent(workspaceSlug)}/` : null;
  return rewriteMarkdownImageSrcs(body, (raw) => {
    const { src, width } = splitImageWidth(raw);
    return withImageWidth(storedImageSrc(src), width);
  });

  function storedImageSrc(src: string): string {
    const unscoped = workspacePrefix && src.startsWith(workspacePrefix)
      ? `/api/${src.slice(workspacePrefix.length)}` : src;
    const driveId = DRIVE_PREVIEW_URL.exec(unscoped)?.[1];
    if (driveId) return `drive:${driveId}`;
    const matchedPrefix = src.startsWith(scopedPrefix) ? scopedPrefix : src.startsWith(prefix) ? prefix : null;
    if (!matchedPrefix) return src;
    const encoded = src.slice(matchedPrefix.length);
    try {
      return encoded
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/");
    } catch {
      return src; // a malformed escape is not ours to "fix"
    }
  }
}
