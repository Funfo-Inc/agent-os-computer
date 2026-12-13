import { NextResponse } from "next/server";

import { checkCardLink } from "@/lib/client-api/cards";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ token: string }> };

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * What a connect card's page asks while the person signs in elsewhere. Says
 * only where the link stands; finding the account connected is what tells the
 * client and the agent.
 */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { token } = await params;
    return NextResponse.json({ state: await checkCardLink(supabaseAdmin(), token) }, { headers: NO_STORE });
  } catch (error) {
    console.error("[client api] connect status failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ state: "waiting" }, { headers: NO_STORE });
  }
}
