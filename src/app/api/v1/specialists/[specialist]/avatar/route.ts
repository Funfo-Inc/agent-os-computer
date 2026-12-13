import { clientApiError } from "@/lib/client-api/errors";
import { specialistAvatarSvg } from "@/lib/client-api/specialists";

export const runtime = "nodejs";

type Params = { params: Promise<{ specialist: string }> };

/**
 * A pre-built agent's picture, as an SVG file (docs/client-api.md). No key:
 * a client puts this address in an `<img>` in its users' browsers, and the
 * picture is the same one the public Talent pool shows. Drawn from the
 * specialist's id alone, so there is nothing of a customer's in it.
 */
export async function GET(_request: Request, { params }: Params) {
  const svg = specialistAvatarSvg((await params).specialist);
  if (!svg) return clientApiError(404, "specialist_not_found", "No pre-built agent has that id.");
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      // The mark changes only with a deploy.
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
