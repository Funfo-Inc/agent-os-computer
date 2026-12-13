/**
 * Deployment-skew guard for specialist updates.
 *
 * A browser tab keeps talking to the deployment its bundle came from, so a page
 * opened before a release can POST an update to a server whose
 * `SPECIALIST_TEMPLATES` are older than the version the page is offering. The
 * apply path then does exactly what it was asked — adopt the OLD template over
 * itself, stamp the OLD version, return 200 — and the user is told the update
 * succeeded while nothing changed. That is not hypothetical: on 2026-08-27 three
 * consecutive applies of `screenshot-librarian` recorded
 * "Update screenshot-librarian 1.2.0 → 1.2.0" against a server still on the
 * pre-release build, under a green "All specialists updated." toast.
 *
 * So the client states which version it believes it is applying, and the server
 * refuses the write when it ships a different one — the same expected-value
 * bargain `project_upsert`'s `expected_hash` makes for Page writes. The caller
 * gets a 409 telling it to reload, instead of a 200 that means nothing.
 */

import { NextResponse } from "next/server";

import type { SpecialistTemplate } from "./types";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Pull `expectedVersion` off a request body, tolerating any shape. */
export function readExpectedVersion(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { expectedVersion?: unknown }).expectedVersion;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/**
 * A 409 when the caller's expected version isn't the one this server ships, or
 * null to proceed. Omitting `expectedVersion` is allowed and skips the check —
 * older clients and the runtime `specialist_*` tools don't send one, and
 * refusing them outright would break paths that were never skewed.
 */
export function specialistVersionSkewResponse(
  template: SpecialistTemplate,
  expectedVersion: string | null,
): NextResponse | null {
  if (!expectedVersion || expectedVersion === template.version) return null;
  return NextResponse.json(
    {
      error:
        `This page is from an older release of Agent OS: it offered ${template.slug} ` +
        `${expectedVersion}, but this server ships ${template.version}. ` +
        `Reload the page and apply the update again.`,
      code: "version-skew",
      expectedVersion,
      serverVersion: template.version,
    },
    { status: 409, headers: NO_STORE },
  );
}
