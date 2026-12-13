/**
 * Request header carrying the workspace slug for `/api/w/<slug>/*` calls.
 *
 * Set by `src/proxy.ts` when it rewrites `/api/w/<slug>/<rest>` to
 * `/api/<rest>` — the rewrite replaced an HTTP self-proxy route that doubled
 * every workspace API call (second request, second auth resolution, second
 * lambda invocation on Vercel).
 *
 * Consumers: `currentTenant()` resolves the active workspace from this header
 * before falling back to the cookie, and `requireTenantMember` rejects
 * requests whose path tenant doesn't belong to the slug in the URL.
 *
 * A client can send this header directly to `/api/*` (bypassing the rewrite);
 * that is safe by construction — the value is only ever used after validating
 * the caller's own membership in the named workspace, exactly like the
 * cookie it shadows.
 *
 * This module must stay dependency-free: it is imported by the proxy, which
 * cannot pull in server-only/Supabase code.
 */
export const WORKSPACE_SLUG_HEADER = "x-funfo-workspace-slug";
