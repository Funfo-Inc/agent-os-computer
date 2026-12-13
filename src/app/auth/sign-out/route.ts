import { NextResponse, type NextRequest } from "next/server";

import { clearActiveWorkspaceCookie } from "@/lib/api/current-tenant";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * POST-only sign-out so a stray prefetch can't end the session.
 * The actual cookie clearing happens inside the server client's adapter.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  // Drop the workspace selection so the next sign-in re-picks a default
  // membership rather than landing on a stale tenant id.
  await clearActiveWorkspaceCookie();
  return NextResponse.redirect(new URL("/login", request.nextUrl.origin), {
    status: 303,
  });
}
