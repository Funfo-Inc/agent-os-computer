import { NextResponse } from "next/server";

import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import { loadProjectDirectory } from "@/lib/projects/directory";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Who can be `@`-mentioned in this project's discussion: the project's people
 * and agents, with display names for the composer's autocomplete and the
 * mention chips in rendered messages.
 *
 * Deliberately *not* the whole workspace — mentioning someone who can't read
 * the project would notify them about a discussion they can't open, and
 * mentioning an agent that isn't a member would run it without the project's
 * pages and tables in scope.
 */
export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  try {
    // Only offer agents this user is allowed to run — mentioning one starts an
    // unattended run. Reuse the hydrated agent rows and the known tenant role
    // instead of querying each agent's permissions again.
    const directory = await loadProjectDirectory(
      supabaseAdmin(),
      resolved.access.tenantId,
      id,
      { userId: resolved.access.userId, tenantRole: resolved.access.tenantRole },
    );
    // `callerUserId` rides along so the message list can highlight mentions of
    // the reader without a second round-trip.
    return NextResponse.json(
      { ...directory, callerUserId: resolved.access.userId },
      { headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "failed to load members" },
      { status: 500, headers: NO_STORE },
    );
  }
}
