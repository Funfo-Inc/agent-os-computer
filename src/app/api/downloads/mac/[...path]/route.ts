import { NextResponse } from "next/server";

import { macDownload } from "@/lib/downloads/mac-release";
import { isLocalEdition } from "@/lib/local-edition";
import { presignGet } from "@/lib/r2/client";

/**
 * GET /api/downloads/mac/release.json
 * GET /api/downloads/mac/blobs/sha256/<hash>
 * GET /api/downloads/mac/Agent-OS.dmg
 * GET /api/downloads/mac/appcast.xml
 *
 * Where the Mac app is downloaded from, where a Mac that has just been
 * given the app fetches its Linux kernel and images at first launch
 * (`local/mac/vm/README.md`, "A release"), and where the app looks for a
 * newer app (Sparkle). Open to anyone: it is a download.
 *
 * Each request is answered with a redirect to a short-lived address in the
 * file store, so the gigabytes travel from the store and this app only
 * points the way. The files stay private in the store: only the kinds of
 * file a release has can be named here (`macDownload`).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
/** Long enough for the largest file on a slow line; the app asks again for each file. */
const LINK_SECONDS = 6 * 60 * 60;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await params;
  const download = macDownload(path);
  // An app on someone's own Mac hands out no downloads: its file store is theirs.
  if (!download || isLocalEdition()) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }
  const address = await presignGet(download.key, {
    expiresIn: LINK_SECONDS,
    ...(download.saveAs ? { downloadFilename: download.saveAs } : {}),
  });
  return NextResponse.redirect(address, { status: 302, headers: NO_STORE });
}
