import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { isLocalEdition } from "@/lib/local-edition";
import { stopMacServer } from "@/lib/local/preview-bridge";
import type { StopResult } from "@/lib/local/preview-programs";
import { stopRuntimeProgram } from "@/lib/runtime/agent-servers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * What Stop came to: `supported: false` when this Mac app or agent computer is
 * too old to stop one, and for a server on the Mac that was not stopped, why
 * (`reason`, and the `label` of the launchd job that runs it).
 */
export type StopAnswer = StopResult & { supported: boolean };

/**
 * Stop on a row of the Browser tab's list of running servers. The request
 * names a port and whose it is, never a process: what ends is worked out
 * where the server runs, from what listens on that port now. A server on the
 * Mac is ended by the VM tool there, and only one from a folder picked for
 * that agent; a program inside the agent computer is ended by the agent
 * computer, which never ends the coding tool that started it. Only a local
 * edition has this; everywhere else the address does not exist.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });

  const body = (await request.json().catch(() => null)) as { port?: unknown; agentSlug?: unknown; onMac?: unknown } | null;
  const port = body?.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535) {
    return NextResponse.json({ error: "port must be a port number" }, { status: 400, headers: NO_STORE });
  }
  const agentSlug = typeof body?.agentSlug === "string" && body.agentSlug.trim() ? body.agentSlug.trim() : null;

  let answer: StopAnswer;
  if (body?.onMac === true) {
    // A server on the Mac is always some agent's: one from a folder picked for it.
    answer = agentSlug ? await stopMacServer({ port, agentSlug }) : { stopped: false, supported: true };
  } else {
    // `supported: false`: an agent computer from before 0.351.0, which lists programs and cannot stop one.
    answer = await stopRuntimeProgram(tenant.tenantId, { port, agentSlug });
  }
  return NextResponse.json(answer, { headers: NO_STORE });
}
