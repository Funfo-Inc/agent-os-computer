import type { NextRequest } from "next/server";

import { hasCurrentLegalAgreement, isSameOriginPost, LEGAL_VERSION } from "@/lib/auth/legal-agreement";
import { approveMacLink, MacSharingError, macSharingErrorResponse } from "@/lib/api/mac-sharing";
import { normalizeUserCode } from "@/lib/api/mac-sharing-helpers";
import { macCloudProfile } from "@/lib/mac-cloud-profile";
import { normalizeLocale } from "@/lib/i18n/locales";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The signed-in person approves the Mac named on the link page. Someone who
 * has not agreed to the current Terms and Privacy Policy agrees here (the
 * box on the page), as `/auth/agreement` would record it.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!isSameOriginPost(request.headers.get("origin"), request.nextUrl.origin)) return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null) as { code?: unknown; agreed?: unknown; includeProfile?: unknown; locale?: unknown } | null;
  try {
    const userCode = normalizeUserCode(body?.code);
    if (!userCode) throw new MacSharingError(400, "This code isn't valid. Start again from your Mac.");
    const { data: { user }, error } = await (await supabaseServer()).auth.getUser();
    if (error || !user) throw new MacSharingError(401, "Sign in first.");
    if (!hasCurrentLegalAgreement(user)) {
      if (body?.agreed !== true) throw new MacSharingError(400, "Agree to the Terms of Service and the Privacy Policy first.");
      // Only the caller's own receipt, in server-owned metadata (as /auth/agreement/accept).
      const { error: saveError } = await supabaseAdmin().auth.admin.updateUserById(user.id, {
        app_metadata: { legal_acceptance: { version: LEGAL_VERSION, locale: normalizeLocale(body?.locale), accepted_at: new Date().toISOString() } },
      });
      if (saveError) throw new MacSharingError(503, "Could not save your agreement. Try again.");
    }
    const profile = body?.includeProfile === true ? macCloudProfile(user.user_metadata, request.nextUrl.origin) : undefined;
    if (!(await approveMacLink(userCode, user.id, profile))) {
      throw new MacSharingError(410, "This code has expired or was already used. Start again from your Mac.");
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return macSharingErrorResponse(error, "Could not approve a link");
  }
}
