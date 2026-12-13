import { NextResponse } from "next/server";

import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * POST /api/embed/consent
 *
 * Records that the calling embed member accepted the "start using the agents"
 * dialog, by stamping `user_metadata.embed_consented_at`. Bearer-authed (the
 * embed has no cookie); the client reaches it via the workspace rewrite
 * `/api/w/<slug>/embed/consent` so the proxy doesn't bounce it to /login.
 * Idempotent — re-consenting just refreshes the timestamp.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(): Promise<Response> {
  const authed = await resolveAuthedUser();
  if (!authed) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const { user } = authed;
  const admin = supabaseAdmin();
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    user_metadata: {
      ...(user.user_metadata ?? {}),
      embed_consented_at: new Date().toISOString(),
    },
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
