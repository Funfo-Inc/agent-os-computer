import { NextResponse, type NextRequest } from "next/server";

import { isSameOriginPost } from "@/lib/auth/legal-agreement";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Declining signs this browser out; it posts here for the same reason as accept. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginPost(request.headers.get("origin"), request.nextUrl.origin)) {
    return new NextResponse(null, { status: 403 });
  }
  const sb = await supabaseServer();
  await sb.auth.signOut({ scope: "local" });
  return NextResponse.redirect(new URL("/", request.nextUrl.origin), { status: 303 });
}
