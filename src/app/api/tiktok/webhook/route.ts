import { NextResponse, type NextRequest } from "next/server";

import { captureHandledError } from "@/lib/observability/sentry-server";
import { handleTiktokAuthorizationRemoved, tiktokClient } from "@/lib/serverless/tiktok-oauth";
import { parseTiktokWebhook, verifyTiktokSignature } from "@/lib/tiktok/webhook";

/**
 * POST /api/tiktok/webhook — TikTok's event deliveries for the Agent OS app
 * (set as the app's webhook callback URL in the TikTok developer portal).
 *
 * The one event acted on is `authorization.removed`: the person disconnected
 * Agent OS in the TikTok app, deleted their TikTok account, or TikTok ended
 * the access. The token is already dead when this arrives. What each agent
 * connected to that account stored from TikTok is recorded for deletion, and
 * the connection is marked (docs/data-deletion.md, "TikTok"). A removal our
 * own disconnect caused (reason 5) needs nothing: the disconnect did it.
 *
 * Unauthenticated by design: the signature made with the app's client secret
 * is the proof. TikTok wants a 200 at once and retries anything else for up
 * to 72 hours, so a delivery we can't use is acknowledged, and one we failed
 * to act on is not.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest): Promise<Response> {
  const client = tiktokClient();
  if (!client) return NextResponse.json({ error: "TikTok isn't set up" }, { status: 503, headers: NO_STORE });
  const rawBody = await request.text();
  const signed = verifyTiktokSignature({
    header: request.headers.get("tiktok-signature"),
    rawBody,
    clientSecret: client.clientSecret,
  });
  if (!signed) return NextResponse.json({ error: "bad signature" }, { status: 401, headers: NO_STORE });

  const event = parseTiktokWebhook(rawBody);
  if (event?.event === "authorization.removed" && event.openId) {
    try {
      await handleTiktokAuthorizationRemoved(event.openId, event.reason, event.createdAt);
    } catch (error) {
      // Not acknowledged: TikTok delivers it again, and the handler is safe to repeat.
      captureHandledError(error, { route: "/api/tiktok/webhook", tags: { tiktok_event: event.event } });
      return NextResponse.json({ error: "could not record the removal" }, { status: 500, headers: NO_STORE });
    }
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
