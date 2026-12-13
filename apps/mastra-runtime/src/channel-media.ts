// Durable R2 copies of channel media, via the control plane.
//
// The runtime has no R2 credentials by design (storage-boundary rule): it asks
// the control plane to mint a presigned PUT (`POST /api/runtime/channel-media`,
// gateway-authed) and uploads the bytes directly to the bucket — the
// browser-screenshot offload pattern. Two lanes:
//   - inbound (`drive` option): the durable copy is registered as a real Drive
//     object owned by the paired member (LINE) or the workspace owner — it
//     shows up in the Drive UI under `Channel media/<date>/`. After the PUT
//     the runtime flips the row ready via `/api/runtime/drive/finalize`;
//     `memberUrl` serves it to signed-in members.
//   - outbound (`publicUrl` option): row-less copy under the `channel-media/`
//     R2 prefix plus an HMAC capability URL needing no session — what LINE
//     outbound delivery hands to `originalContentUrl` (LINE clients fetch it
//     cookie-less). Never registered in Drive.
//
// Everything is best-effort: any failure logs and returns null, and callers
// carry on without the durable copy — media handling must never block a
// message.

import { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

export type ChannelMediaUpload = {
  /** Absolute URL, workspace-member authed. */
  memberUrl: string;
  /** Absolute HMAC capability URL, or null when not requested/configured. */
  publicUrl: string | null;
  /** Drive object id when the copy was registered in Drive (inbound lane). */
  driveObjectId: string | null;
  /**
   * Signed, cookie-free URL an LLM provider can fetch the ORIGINAL bytes from
   * (Drive lane only) — the same `/api/attachments/<id>?…sig=` file part the
   * web chat sends. Hydrators hand this to the model instead of base64'ing a
   * capped copy into the message (inline-image-fit.ts). Null when the control
   * plane could not mint one (no proxy secret, unreachable app URL).
   */
  modelUrl: string | null;
};

export type ChannelMediaDriveRegistration = {
  /** Display filename for the Drive row; null lets the control plane pick. */
  filename: string | null;
  agentSlug: string;
  channel: "lark" | "line" | "slack" | "teams" | "imessage" | "discord" | "wechat" | "email";
  /** LINE sender id so the control plane can map to the paired member. */
  lineUserId?: string | null;
};

/**
 * The reason a media request failed, short enough to log.
 *
 * The control plane answers with `{ error }`; R2 answers with XML. Both are
 * worth keeping, so this falls back to the raw body rather than insisting on
 * JSON. Reading the body cannot itself break the caller — a failed read just
 * yields "no body", and the upload was already being abandoned.
 */
async function describeFailure(response: Response): Promise<string> {
  let body: string;
  try {
    body = (await response.text()).trim();
  } catch {
    return "unreadable body";
  }
  if (!body) return "no body";
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error) return parsed.error.slice(0, 300);
  } catch {
    // Not JSON — an R2 XML fault, an HTML error page, a proxy's plain text.
  }
  return body.replace(/\s+/g, " ").slice(0, 300);
}

export async function uploadChannelMedia(
  bytes: Buffer,
  contentType: string,
  options?: { publicUrl?: boolean; drive?: ChannelMediaDriveRegistration },
): Promise<ChannelMediaUpload | null> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return null;
  try {
    const mint = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/channel-media`,
      env.gatewaySecret,
      {
        tenantId: env.tenantId,
        contentType,
        ...(options?.publicUrl ? { publicUrl: true } : {}),
        ...(options?.drive
          ? {
              drive: {
                channel: options.drive.channel,
                agentSlug: options.drive.agentSlug,
                ...(options.drive.filename ? { filename: options.drive.filename } : {}),
                ...(options.drive.lineUserId ? { lineUserId: options.drive.lineUserId } : {}),
              },
            }
          : {}),
      },
      { timeoutMs: 10_000 },
    );
    if (!mint.ok) {
      // The status alone is not a diagnosis. The Drive lane answers 500 with
      // `drive registration failed: <message>` for every way registration can
      // throw — no owning member, a folder path that would not resolve, the
      // row insert — and on 2026-09-14 one of those cost a receipt photo its
      // full-resolution copy with nothing kept to say which. Read the reason
      // while it still exists; the copy is still best-effort either way.
      console.warn(
        `[channel-media] presign mint failed (HTTP ${mint.status}): ${await describeFailure(mint)}; skipping durable copy`,
      );
      return null;
    }
    const body = (await mint.json().catch(() => null)) as {
      uploadUrl?: unknown;
      mediaPath?: unknown;
      publicPath?: unknown;
      objectId?: unknown;
      modelUrl?: unknown;
    } | null;
    if (typeof body?.uploadUrl !== "string" || typeof body?.mediaPath !== "string") return null;
    const put = await fetch(body.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: bytes,
      signal: AbortSignal.timeout(30_000),
    });
    if (!put.ok) {
      console.warn(
        `[channel-media] R2 upload failed (HTTP ${put.status}): ${await describeFailure(put)}; skipping durable copy`,
      );
      return null;
    }
    // Drive lane: the row stays `pending` (invisible to pickers, uncounted)
    // until finalize confirms the bytes landed. A failed finalize means no
    // usable Drive copy — drop the link rather than note a dead one.
    const objectId = typeof body.objectId === "string" ? body.objectId : null;
    if (objectId) {
      const finalize = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/drive/finalize`,
        env.gatewaySecret,
        { tenantId: env.tenantId, objectId },
        { timeoutMs: 10_000 },
      );
      if (!finalize.ok) {
        console.warn(
          `[channel-media] drive finalize failed (HTTP ${finalize.status}): ${await describeFailure(finalize)}; skipping durable copy`,
        );
        return null;
      }
    }
    return {
      memberUrl: `${env.agentOsApiUrl}${body.mediaPath}`,
      publicUrl:
        typeof body.publicPath === "string" ? `${env.agentOsApiUrl}${body.publicPath}` : null,
      driveObjectId: objectId,
      // Only meaningful once the row is ready: the proxy route refuses a
      // pending object, and finalize is what flips it.
      modelUrl: objectId && typeof body.modelUrl === "string" ? body.modelUrl : null,
    };
  } catch (err) {
    console.warn("[channel-media] upload errored; skipping durable copy", err);
    return null;
  }
}

/**
 * The suffix inbound hydrators append inside their workspace-path notes.
 * Wording matters: the link needs a workspace sign-in, so the agent must not
 * hand it to external parties expecting it to open.
 */
export function durableLinkSuffix(upload: ChannelMediaUpload | null): string {
  if (!upload) return "";
  return upload.driveObjectId
    ? ` — saved to Drive (agent computer sign-in required): ${upload.memberUrl}`
    : ` — durable link (agent computer sign-in required): ${upload.memberUrl}`;
}
