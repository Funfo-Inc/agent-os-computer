import type { NextRequest } from "next/server";

import { resolveProjectAccess } from "@/lib/api/projects";
import { discussionEventsResponse } from "@/lib/feed/turns/discussion-events";
import { projectEventStream } from "@/lib/feed/turns/events-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Catch-up for a project's live discussions: every event after `after` on the
 * project's stream, in sequence order — the topic channel and the discussions
 * beside its tables, pages and apps together. A client applies Broadcast
 * events on the private topic `project:<id>` as they arrive, keeps the ones
 * whose payload names its anchor, and asks here after any gap. `reset` means
 * the log no longer reaches back that far: reload the discussion instead.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  return discussionEventsResponse({
    tenantId: resolved.access.tenantId,
    stream: projectEventStream(id),
    after: request.nextUrl.searchParams.get("after"),
  });
}
