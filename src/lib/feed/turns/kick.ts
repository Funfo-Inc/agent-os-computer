import "server-only";

import { after } from "next/server";

/**
 * Deliver a tenant's ready turns right after the response, instead of waiting
 * for the one-minute cron. Only a fast path: the turns are already durable in
 * Postgres, so a kick that dies with its function costs a minute, not a reply.
 */
export function scheduleTurnDispatch(tenantId: string): void {
  const start = async () => {
    try {
      const { runTurnDispatch } = await import("./run");
      await runTurnDispatch({ tenantId });
    } catch (error) {
      console.error("[feed turns] dispatch kick failed", error instanceof Error ? error.message : error);
    }
  };
  try {
    after(start);
  } catch {
    // Outside a request (scripts, tests): run it now instead.
    void start();
  }
}
