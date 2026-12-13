/**
 * Whether a stored dynamic client registration was made for a DIFFERENT
 * OAuth callback than `redirectUrl`.
 *
 * `clientInfo` is the MCP SDK's persisted `client_info`: the RFC 7591
 * registration response, which echoes the `redirect_uris` the client was
 * registered with. An authorization server matches `redirect_uri` against
 * that list exactly, so reusing a registration made for another callback gets
 * the consent refused before the user sees it (Sentry: "Invalid redirect
 * URI"). One connection row can meet two callbacks: local dev and the
 * deployed app share one database, and the in-chat sign-in always starts from
 * the deployed origin while the Connections tab starts from whichever origin
 * the browser is on.
 *
 * Only answers true when the registration names its callbacks and this one is
 * not among them — a pre-registered client (no `redirect_uris` stored) or an
 * unreadable value is left alone.
 */
export function registrationTargetsOtherCallback(
  clientInfo: string | undefined,
  redirectUrl: string,
): boolean {
  if (!clientInfo) return false;
  let uris: unknown;
  try {
    uris = (JSON.parse(clientInfo) as { redirect_uris?: unknown }).redirect_uris;
  } catch {
    return false;
  }
  if (!Array.isArray(uris) || uris.length === 0) return false;
  return !uris.includes(redirectUrl);
}
