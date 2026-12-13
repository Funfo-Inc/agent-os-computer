import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { sweepWorkspaceFileRelays } from "@/lib/api/workspace-file-relay-sweep";
import { expireStalePendingFileLinks, liveFileLinkKeys } from "@/lib/api/agent-file-links";
import { ACCOUNT_SHARE_KEY_PATTERN } from "@/lib/api/mac-sharing-helpers";
import { sweepPublicFileSnapshots } from "@/lib/api/public-files-sweep";
import { deleteObject, listObjects } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;

function timingSafeBearerMatch(secret: string, header: string | null): boolean {
  const token = typeof header === "string" ? header.replace(/^Bearer\s+/i, "").trim() : "";
  try {
    const a = Buffer.from(secret, "utf8");
    const b = Buffer.from(token, "utf8");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function isAuthorized(request: NextRequest): boolean {
  const env = serverEnv();
  const authHeader = request.headers.get("authorization");
  const cronSecret = env.cronSecret;
  if (cronSecret && cronSecret.length >= 16 && timingSafeBearerMatch(cronSecret, authHeader)) {
    return true;
  }
  const gateway = env.runtimeGatewaySecret;
  if (gateway && gateway.length >= 16 && timingSafeBearerMatch(gateway, authHeader)) {
    return true;
  }
  return false;
}

/**
 * Expire workspace-file relay objects under `relay/` in R2 — the short-lived
 * copies the preview/download route stages so the browser can pull bytes
 * from R2 instead of over runtime exec. Age-based because the control plane
 * never observes the browser's download completing; see
 * src/lib/api/workspace-file-relay-sweep.ts.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const tally = await sweepWorkspaceFileRelays({
    list: (prefix, continuationToken) => listObjects({ prefix, continuationToken }),
    remove: deleteObject,
  });
  const snapshots = await sweepPublicFileSnapshots({
    list: continuationToken => listObjects({ prefix: "public-files/", continuationToken }),
    referenced: async keys => {
      const { data, error } = await supabaseAdmin().from("workspace_file_publications").select("r2_key").in("r2_key", keys);
      if (error) throw error;
      return new Set((data ?? []).map(row => row.r2_key));
    },
    remove: deleteObject,
  });
  // Agent file links: drop reservations whose upload never finished, then
  // reclaim every snapshot no live link references (the same day of grace):
  // orphans, and the bytes of file links past their 30 days.
  let expiredPending = 0;
  const linkErrors: string[] = [];
  try {
    expiredPending = await expireStalePendingFileLinks();
  } catch {
    linkErrors.push("Could not expire unfinished links.");
  }
  const links = await sweepPublicFileSnapshots({
    keyPattern: /^file-links\/[^/]+\/[^/]+$/,
    list: continuationToken => listObjects({ prefix: "file-links/", continuationToken }),
    referenced: keys => liveFileLinkKeys(keys),
    remove: deleteObject,
  });
  links.errors.push(...linkErrors);
  // Free shares from a Mac (`mac-sharing.ts`): uploads never finished, replaced
  // versions, and the bytes of accounts deleted since (the rows cascade).
  const accountShares = await sweepPublicFileSnapshots({
    keyPattern: ACCOUNT_SHARE_KEY_PATTERN,
    list: continuationToken => listObjects({ prefix: "account-shares/", continuationToken }),
    referenced: async keys => {
      const { data, error } = await supabaseAdmin().from("account_file_shares").select("r2_key").in("r2_key", keys);
      if (error) throw error;
      return new Set((data ?? []).map(row => row.r2_key));
    },
    remove: deleteObject,
  });
  const ok = tally.errors.length === 0 && snapshots.errors.length === 0 && links.errors.length === 0
    && accountShares.errors.length === 0;
  return NextResponse.json({ ok, ...tally, snapshots, fileLinks: { ...links, expiredPending }, accountShares }, { headers: NO_STORE });
}
