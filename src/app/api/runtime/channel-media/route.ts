import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import {
  INBOUND_CHANNELS,
  isInboundChannel,
  reserveChannelInboundFile,
} from "@/lib/drive/channel-inbound";
import { captureHandledError } from "@/lib/observability/sentry-server";
import {
  CHANNEL_MEDIA_PUBLIC_TTL_SECONDS,
  channelMediaExtension,
  channelMediaKey,
  channelMediaPath,
  publicChannelMediaPath,
} from "@/lib/r2/channel-media";
import { presignGet, presignPut } from "@/lib/r2/client";

/**
 * POST /api/runtime/channel-media
 *
 * Runtime-only (browser-screenshots pattern): mints a presigned R2 PUT for
 * one piece of channel media — an image/file a user sent through a chat
 * channel (Lark, LINE, Slack, Teams, iMessage, Discord, WeChat, email),
 * or one an agent is sending out — so a durable copy exists off the runtime
 * volume. Returns the stable member-authed serving path the runtime notes
 * into message text and, when `publicUrl` is requested, the HMAC-signed
 * public variant LINE outbound delivery needs (`originalContentUrl` must be
 * fetchable with no cookies).
 *
 * With a `drive` block the durable copy is instead registered as a real
 * Drive object (inbound lane): this route resolves the owning member
 * (paired LINE sender, else the agent's owner), reserves the pending
 * `drive_objects` row under `<member>/Channel media/<date>/`, and returns
 * the object id — the runtime PUTs the bytes then flips the row ready via
 * /api/runtime/drive/finalize. `publicUrl` and `drive` are mutually
 * exclusive: public HMAC URLs exist for outbound LINE delivery, which never
 * registers in Drive.
 *
 * With `directUrl` (outbound only, like `publicUrl`) the answer also carries
 * a presigned R2 GET for the same object, valid for an hour: what Instagram
 * downloads a post's photo or video from (the `instagram_post` tool). A
 * service that fetches the media itself gets it straight from storage, so a
 * reel of a few hundred MB never streams through a function here.
 *
 * Body: {
 *   tenantId: string,
 *   contentType: string,
 *   publicUrl?: boolean,
 *   directUrl?: boolean,
 *   drive?: {
 *     filename?: string,
 *     agentSlug?: string,
 *     channel: "lark" | "line" | "slack" | "teams" | "imessage" | "discord" | "wechat" | "email",
 *     lineUserId?: string,
 *   },
 * }
 * 200:  { uploadUrl: string, mediaPath: string, publicPath: string | null,
 *         directUrl?: string, objectId?: string, modelUrl?: string | null }
 *
 * `modelUrl` (Drive lane only) is the signed, cookie-free URL an LLM provider
 * fetches the bytes from — the same `/api/attachments/<id>?…sig=` shape web
 * chat attachments use, bound to the member who owns the row. The runtime
 * hands it to the model as a URL file part instead of base64'ing a capped
 * copy of the image into the message; null when the proxy isn't configured.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIME_RE = /^[\w.+-]+\/[\w.+-]+$/;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    contentType?: unknown;
    publicUrl?: unknown;
    directUrl?: unknown;
    drive?: {
      filename?: unknown;
      agentSlug?: unknown;
      channel?: unknown;
      lineUserId?: unknown;
    } | null;
  } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  const contentType = typeof body?.contentType === "string" ? body.contentType : "";
  if (contentType.length > 100 || !MIME_RE.test(contentType)) {
    return NextResponse.json({ error: "contentType required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  if (body?.drive && typeof body.drive === "object") {
    const channel = body.drive.channel;
    if (!isInboundChannel(channel)) {
      return NextResponse.json(
        { error: `drive.channel must be one of ${INBOUND_CHANNELS.join(", ")}` },
        { status: 400, headers: NO_STORE },
      );
    }
    try {
      const reservation = await reserveChannelInboundFile({
        tenantId,
        contentType,
        filename: typeof body.drive.filename === "string" ? body.drive.filename : null,
        agentSlug: typeof body.drive.agentSlug === "string" ? body.drive.agentSlug : null,
        channel,
        lineUserId: typeof body.drive.lineUserId === "string" ? body.drive.lineUserId : null,
      });
      return NextResponse.json(
        {
          uploadUrl: reservation.uploadUrl,
          mediaPath: reservation.mediaPath,
          publicPath: null,
          objectId: reservation.objectId,
          modelUrl: reservation.modelUrl,
        },
        { headers: NO_STORE },
      );
    } catch (error) {
      // Handing the reason back is not enough on its own: the runtime treats
      // a durable copy as best-effort, so the only consequence a caller sees
      // is a message whose image quietly loses its full-resolution lane.
      // Report it, or nobody learns this happened.
      captureHandledError(error, {
        route: "/api/runtime/channel-media",
        tags: { tenant_id: tenantId, channel },
      });
      const message = error instanceof Error ? error.message : String(error);
      return NextResponse.json(
        { error: `drive registration failed: ${message}` },
        { status: 500, headers: NO_STORE },
      );
    }
  }

  const period = new Date().toISOString().slice(0, 7);
  const file = `${randomUUID()}.${channelMediaExtension(contentType)}`;
  const uploadUrl = await presignPut(channelMediaKey(tenantId, period, file), {
    contentType,
    expiresIn: 600,
  });

  // The public variant is only mintable when the signing secret is configured;
  // returning null (not an error) lets the runtime degrade gracefully.
  const secret = serverEnv().attachmentProxySecret;
  const publicPath =
    body?.publicUrl === true && secret
      ? publicChannelMediaPath(
          {
            tenantId,
            period,
            file,
            exp: Math.floor(Date.now() / 1000) + CHANNEL_MEDIA_PUBLIC_TTL_SECONDS,
          },
          secret,
        )
      : null;

  const directUrl =
    body?.directUrl === true ? await presignGet(channelMediaKey(tenantId, period, file), { expiresIn: 3600 }) : undefined;

  return NextResponse.json(
    { uploadUrl, mediaPath: channelMediaPath(tenantId, period, file), publicPath, ...(directUrl ? { directUrl } : {}) },
    { headers: NO_STORE },
  );
}
