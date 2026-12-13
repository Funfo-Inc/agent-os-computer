import { connectionLaneRoute } from "@/lib/connections/handlers";

/**
 * LEGACY alias for `/api/admin/tenants/{id}/connections/lark`
 * (docs/plans/connection-lanes.md) — kept so pre-lane callers keep working.
 * New code should use the generic connections route. The Lark lane keeps its
 * device-flow wizard contract (POST action start/confirm — see the lark
 * handler in src/lib/connections/handlers.ts).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const handlers = connectionLaneRoute("lark");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
