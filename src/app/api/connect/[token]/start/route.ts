import { cardLinkMissingPage, cardLinkRefusalPage } from "@/lib/client-api/card-page";
import { startCardLink, viewCardLink } from "@/lib/client-api/cards";
import { oauthPageLocale } from "@/lib/oauth/callback-rules";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ token: string }> };

/**
 * The person pressed Continue on a connect card's page: send them to the
 * service's own sign-in. A POST from that page's form, so opening the link in
 * a preview or a scanner starts nothing.
 */
export async function POST(request: Request, { params }: Params) {
  const locale = oauthPageLocale(request);
  try {
    const { token } = await params;
    const admin = supabaseAdmin();
    const started = await startCardLink(admin, token);
    if (started.ok) {
      return new Response(null, {
        status: 303,
        headers: { Location: started.url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
      });
    }
    const view = started.reason === "not_found" ? null : await viewCardLink(admin, token);
    return cardLinkRefusalPage(locale, started.reason, view);
  } catch (error) {
    console.error("[client api] connect start failed", error instanceof Error ? error.message : error);
    return cardLinkMissingPage(locale);
  }
}
