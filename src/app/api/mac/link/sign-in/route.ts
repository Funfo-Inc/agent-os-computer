import type { NextRequest } from "next/server";

import { isSameOriginPost } from "@/lib/auth/legal-agreement";
import { MacSharingError, macSharingErrorResponse, prepareMacLinkSignIn } from "@/lib/api/mac-sharing";
import { normalizeUserCode } from "@/lib/api/mac-sharing-helpers";
import { normalizeLocale } from "@/lib/i18n/locales";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The link page (`/auth/mac`), before it sends the emailed code: make a free
 * account for an address that has none. This is the only place an account
 * can be made without an invitation, and only while a Mac's link request is
 * open: the cloud's own sign-in page stays invite-only.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!isSameOriginPost(request.headers.get("origin"), request.nextUrl.origin)) return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null) as { code?: unknown; email?: unknown; locale?: unknown } | null;
  const userCode = normalizeUserCode(body?.code);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  try {
    if (!userCode) throw new MacSharingError(400, "This code isn't valid. Start again from your Mac.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new MacSharingError(400, "Enter a valid email address.");
    await prepareMacLinkSignIn({ userCode, email, locale: normalizeLocale(body?.locale) });
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not prepare a sign-in");
  }
}
