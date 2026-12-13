import { cardLinkMissingPage, cardLinkPage } from "@/lib/client-api/card-page";
import { viewCardLink } from "@/lib/client-api/cards";
import { oauthPageLocale } from "@/lib/oauth/callback-rules";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ token: string }> };

/**
 * The page behind a connect card's link (docs/client-api.md). No sign-in: the
 * link is what lets this person connect one account to one agent, for 15
 * minutes. It only shows what that is; `start` is what sends them on.
 */
export async function GET(request: Request, { params }: Params) {
  const locale = oauthPageLocale(request);
  try {
    const { token } = await params;
    const view = await viewCardLink(supabaseAdmin(), token);
    return view ? cardLinkPage({ locale, view, token }) : cardLinkMissingPage(locale);
  } catch (error) {
    console.error("[client api] connect page failed", error instanceof Error ? error.message : error);
    return cardLinkMissingPage(locale);
  }
}
