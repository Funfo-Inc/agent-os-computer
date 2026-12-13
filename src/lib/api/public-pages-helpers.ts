// Pure helpers behind public page publishing (docs/public-pages.md), split
// from the server-only module (`public-pages.ts`) so they can be unit-tested —
// same pattern as src/lib/embed/config-helpers.ts.

import { randomBytes } from "node:crypto";

import { markdownImageTargets, segmentBody } from "@/components/projects/page-embeds";

/** 128 bits, base64url (22 chars) — the capability that IS the read grant. */
export function newPublicId(): string {
  return randomBytes(16).toString("base64url");
}

/** Publish-path shape check, before the runtime is ever asked: bundle-relative,
 * no traversal, a Markdown page, not a reserved generated file. */
export function isPublishablePagePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\")) return false;
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return false;
  if (!path.toLowerCase().endsWith(".md")) return false;
  const name = segments[segments.length - 1]?.toLowerCase();
  return name !== "log.md" && name !== "index.md";
}

/**
 * The only bundle files the public assets route will serve: exactly what the
 * published page's body DISPLAYS — its `html:` embed targets, the bundle
 * images its Markdown shows, and a `video:` embed's poster (the video itself
 * is a Drive file, served by the videos route — see `publicVideoTargets`).
 * Computed from the body on every asset request, so
 * unpublishing or editing the page immediately changes what is reachable —
 * nothing else in the bundle (other pages' reports, stray files under assets/)
 * is exposed by knowing a public URL.
 *
 * Images widen this set only to files the reader can already see rendered on
 * the page, which is the same rule the `html:` half has always followed.
 */
export function publicAssetTargets(body: string): Set<string> {
  const targets = new Set<string>();
  for (const segment of segmentBody(body)) {
    if (segment.kind === "html") targets.add(segment.path);
    if (segment.kind === "video" && segment.poster) targets.add(segment.poster);
  }
  for (const path of markdownImageTargets(body)) targets.add(path);
  return targets;
}

/**
 * The Drive videos a published page makes public: exactly the objects its
 * body plays with a `video:` line, by id. Publishing the Page is what
 * publishes them, and nothing else does: recomputed from the body on every
 * request, so unpublishing the Page, or taking the line out, stops the video
 * being served at once. A Drive file no published Page plays is never public.
 */
export function publicVideoTargets(body: string): Set<string> {
  const targets = new Set<string>();
  for (const segment of segmentBody(body)) {
    if (segment.kind === "video") targets.add(segment.objectId);
  }
  return targets;
}

/** What the public videos route reads of a Drive object before serving it. */
export type PublicVideoCandidate = {
  tenant_id: string;
  kind: string;
  status: string;
  r2_key: string | null;
  trashed_at: string | null;
  filename: string | null;
  mime_type: string | null;
  onboarding_id: string | null;
};

/** Types served for a file whose upload declared none, by its extension. */
const VIDEO_TYPE_BY_EXTENSION: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  webm: "video/webm",
};

/**
 * The content type to serve a Drive object under on a public page, or null
 * when it must not be served there at all.
 *
 * A `video:` line names a Drive object by id, and a writer can put any id
 * they know on the line. So the line alone does not decide: the object has to
 * be a ready, untrashed file of the publication's own agent computer, and it
 * has to BE a video. Without that last check a `video:` line would publish a
 * spreadsheet or a contract as readily as a clip. A personal onboarding file
 * is never public, as it is never shared.
 *
 * The type is the declared one when it is a video type. A file uploaded with
 * no type (some browsers report none) is judged by its extension.
 */
export function publicVideoContentType(
  object: PublicVideoCandidate | null | undefined,
  tenantId: string,
): string | null {
  if (!object || object.tenant_id !== tenantId) return null;
  if (object.kind !== "file" || object.status !== "ready" || object.trashed_at || !object.r2_key) return null;
  if (object.onboarding_id) return null;
  const declared = (object.mime_type ?? "").split(";")[0]!.trim().toLowerCase();
  if (/^video\/[\w.+-]+$/.test(declared)) return declared;
  if (declared && declared !== "application/octet-stream") return null;
  const extension = (object.filename ?? "").split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_TYPE_BY_EXTENSION[extension] ?? null;
}
