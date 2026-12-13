import { connectionLaneRoute } from "@/lib/connections/handlers";

/**
 * The generic connection-lane route (docs/plans/connection-lanes.md): one URL
 * convention for every per-agent authorization —
 *
 *   GET/POST/DELETE /api/admin/tenants/{id}/connections/{lane}
 *
 * where {lane} is a registry id (`src/lib/connections/lanes.ts`). The legacy
 * per-provider routes (`gbp-oauth`, `gws-oauth`, `freee-oauth`, `funfo-pos`,
 * `lark-auth`) delegate to the same handlers; new callers use this form.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
// The Lark lane's disconnect shells into the runtime — same limits as the
// legacy lark-auth route.
export const runtime = "nodejs";
export const maxDuration = 60;

const handlers = connectionLaneRoute();
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
