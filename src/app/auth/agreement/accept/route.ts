import { NextResponse, type NextRequest } from "next/server";

import { agreementResultPath, isSameOriginPost, recordLegalAgreement } from "@/lib/auth/legal-agreement";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The agreement form posts here as a plain HTML form, not a server action.
 * A server action posts to whatever address the browser's router shows, and
 * the agreement screen often opens from a page that was already loaded, so
 * the action landed on that page (`/<slug>/hq`) and failed. A fixed address
 * and a 303 work the same from anywhere.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginPost(request.headers.get("origin"), request.nextUrl.origin)) {
    return new NextResponse(null, { status: 403 });
  }
  const form = await request.formData().catch(() => new FormData());
  const sb = await supabaseServer();
  const result = await recordLegalAgreement(form, {
    getUser: async () => {
      const { data, error } = await sb.auth.getUser();
      return error ? null : data.user;
    },
    save: async (userId, receipt) => {
      // Only the authenticated caller's receipt, in server-owned metadata.
      // The Auth admin API merges this key; do not send other metadata fields.
      const { error } = await supabaseAdmin().auth.admin.updateUserById(userId, {
        app_metadata: { legal_acceptance: receipt },
      });
      if (error) throw error;
    },
    now: () => new Date(),
  });
  // Page gating uses getUser(), so the next page reads the saved receipt
  // directly from Auth rather than relying on an older JWT's metadata.
  const target = agreementResultPath(result, form.get("next"), form.get("locale"));
  return NextResponse.redirect(new URL(target, request.nextUrl.origin), { status: 303 });
}
