/**
 * The Authorization scheme to present an OAuth access token with, from the
 * token response's `token_type`.
 *
 * RFC 6750 makes the scheme case-insensitive, and token endpoints often answer
 * `token_type: "bearer"` — but not every resource server honours that. Sentry's
 * MCP server (mcp.sentry.dev) only parses a capitalised `Bearer `: a lowercase
 * `bearer <token>` is treated as NO credentials and answered with a bare 401,
 * so a connected agent listed no tools at all. The MCP SDK always writes
 * `Bearer`, which is why the control plane's own tool listing worked while the
 * runtime — which builds the header from this value — was refused.
 *
 * Any spelling of bearer (or nothing) becomes the canonical `Bearer`; another
 * scheme (e.g. `DPoP`) is passed through untouched.
 */
export function authorizationScheme(tokenType: string | null | undefined): string {
  const trimmed = tokenType?.trim();
  if (!trimmed || trimmed.toLowerCase() === "bearer") return "Bearer";
  return trimmed;
}
