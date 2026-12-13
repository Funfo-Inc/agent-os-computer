import { NextResponse } from "next/server";

import { hostIdentity } from "@/lib/local/host-identity";
import { isLocalEdition } from "@/lib/local-edition";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Local edition only: this Mac's name, the person's name and their language,
 * for the welcome screen's two boxes (`LocalWelcome`).
 *
 * Answers 404 anywhere else, like `/api/local/enter`.
 */
export async function GET(): Promise<NextResponse> {
  if (!isLocalEdition()) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }
  return NextResponse.json({ identity: await hostIdentity() }, { headers: NO_STORE });
}
