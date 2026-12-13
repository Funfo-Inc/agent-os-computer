import { connectionLaneRoute } from "@/lib/connections/handlers";

/**
 * LEGACY alias for `/api/admin/tenants/{id}/connections/funfo-pos`
 * (docs/plans/connection-lanes.md) — kept so pre-lane callers keep working.
 * New code should use the generic connections route.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;

const handlers = connectionLaneRoute("funfo-pos");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
