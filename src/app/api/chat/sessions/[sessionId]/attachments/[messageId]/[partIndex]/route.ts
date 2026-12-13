import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import {
  collectMessageCollections,
  dataUrlFromPart,
  extractParts,
  isRecord,
  mimeTypeFromDataUrl,
  stringField,
} from "@/lib/chat/stored-message-parts";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isInlineMedia, untrustedFileHeaders } from "@/lib/untrusted-file-headers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PART_INDEX_RE = /^\d{1,4}$/;

/**
 * GET → the raw bytes of one inline `data:` attachment part of a stored
 * message. The transcript route (with `?lazyAttachments=1`) rewrites inline
 * base64 attachments — channel-hydrated Lark/LINE images and PDFs — to URLs
 * under this route so the transcript JSON stays small and the browser fetches
 * (and caches) each attachment on demand, e.g. via a plain `<img>`.
 *
 * Addressing matches what the transcript route minted: `messageId` is the
 * stored message id and `partIndex` indexes that message's `extractParts`
 * array. Auth is the same cookie-session access check as the transcript
 * itself — no signed URLs, so links here never outlive session access.
 */
export async function GET(
  _request: Request,
  ctx: {
    params: Promise<{ sessionId: string; messageId: string; partIndex: string }>;
  },
) {
  const { sessionId, messageId, partIndex } = await ctx.params;
  if (!sessionId || !UUID_RE.test(sessionId)) {
    return NextResponse.json(
      { error: "invalid sessionId" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!messageId || !PART_INDEX_RE.test(partIndex)) {
    return NextResponse.json(
      { error: "invalid attachment reference" },
      { status: 400, headers: NO_STORE },
    );
  }
  const partIdx = Number.parseInt(partIndex, 10);

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const accessResult = await getSessionAccess(supabaseAdmin(), {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    tenantRole: tenant.role,
    // Part of reading the transcript: the agent's owner sees a covered chat's
    // pictures and files along with its text ("Share chat history").
    allowOwnerHistory: true,
  });
  if (!accessResult.ok) {
    return NextResponse.json(
      { error: accessResult.error },
      { status: accessResult.status, headers: NO_STORE },
    );
  }
  const access = accessResult.access;

  const message = await fetchStoredMessage({
    tenantId: tenant.tenantId,
    agentSlug: access.agentSlug,
    sessionId,
    resourceId: access.memoryResourceId,
    messageId: safeDecodeURIComponent(messageId),
  });
  if (message === "asleep") {
    return NextResponse.json(
      { error: "agent computer asleep" },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!message) {
    return NextResponse.json(
      { error: "attachment not found" },
      { status: 404, headers: NO_STORE },
    );
  }

  const part = extractParts(message)[partIdx];
  const dataUrl = part ? dataUrlFromPart(part) : null;
  if (!dataUrl) {
    return NextResponse.json(
      { error: "attachment not found" },
      { status: 404, headers: NO_STORE },
    );
  }

  const decoded = decodeDataUrl(dataUrl);
  if (!decoded) {
    return NextResponse.json(
      { error: "unreadable attachment" },
      { status: 422, headers: NO_STORE },
    );
  }

  const mimeType =
    (part ? stringField(part.mediaType) ?? stringField(part.mimeType) : null) ??
    mimeTypeFromDataUrl(dataUrl) ??
    "application/octet-stream";
  const filename =
    (part ? stringField(part.filename) : null) ??
    (mimeType.startsWith("image/") ? "image" : "file");

  // Stored message parts never change, so let the browser cache aggressively —
  // `private` keeps the bytes out of shared caches (access is per-session).
  // The type and the bytes are whatever was stored with the message, on the
  // app's own origin. Pictures, sound, video and PDF open in place; anything
  // else (an HTML part would run as the person looking at it) is a download.
  // Every answer carries `nosniff` and the sandbox policy untrusted files get.
  const disposition = isInlineMedia(mimeType) ? "inline" : "attachment";
  return new NextResponse(new Uint8Array(decoded), {
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(decoded.byteLength),
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, max-age=86400, immutable",
      ...untrustedFileHeaders(mimeType),
    },
  });
}

/**
 * The stored message row, located via Mastra's `include` lookup
 * (`perPage=0&include=[{id}]` returns exactly the requested message), with a
 * one-window fallback scan for stores that ignore `include`. Returns
 * `"asleep"` when the runtime is scaled to zero — this passive read must not
 * wake it (the transcript that minted the link degrades the same way).
 */
async function fetchStoredMessage(input: {
  tenantId: string;
  agentSlug: string;
  sessionId: string;
  resourceId: string;
  messageId: string;
}): Promise<Record<string, unknown> | "asleep" | null> {
  const base = `/api/memory/threads/${encodeURIComponent(input.sessionId)}/messages?agentId=${encodeURIComponent(input.agentSlug)}&resourceId=${encodeURIComponent(input.resourceId)}`;
  const includeParam = encodeURIComponent(
    JSON.stringify([{ id: input.messageId }]),
  );

  for (const query of [`&perPage=0&include=${includeParam}`, `&perPage=200`]) {
    const { response } = await tenantRuntimeFetch(
      input.tenantId,
      `${base}${query}`,
    );
    if (response.headers.get("X-Runtime-Asleep") === "1") return "asleep";
    if (!response.ok) continue;
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      continue;
    }
    for (const collection of collectMessageCollections(body)) {
      for (const raw of collection) {
        if (!isRecord(raw)) continue;
        const id =
          stringField(raw.id) ??
          stringField(raw.messageId) ??
          stringField(raw.message_id);
        if (id === input.messageId) return raw;
      }
    }
  }
  return null;
}

/**
 * Route params may arrive still percent-encoded depending on the segment;
 * message ids are URL-safe tokens in practice, so decoding is normally a
 * no-op — but never let a malformed sequence turn into a 500.
 */
function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:[^,]*?(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!match) return null;
  const [, base64Flag, payload] = match;
  try {
    if (base64Flag) return Buffer.from(payload, "base64");
    return Buffer.from(decodeURIComponent(payload), "utf8");
  } catch {
    return null;
  }
}
