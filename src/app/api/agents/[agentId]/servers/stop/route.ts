import { NextResponse, type NextRequest } from "next/server";

import { stopRuntimeProgram } from "@/lib/runtime/agent-servers";
import { chatServers, chatServersAccess } from "@/lib/runtime/agent-servers-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

/**
 * `POST /api/agents/<agent>/servers/stop` with `{ port, thread }`: Stop on a
 * row of the cloud Browser tab's list. Only a server that list shows this
 * person now: looked up again, then ended by the agent computer, which works
 * out what ends from what listens on the port and ends only this agent's
 * (apps/mastra-runtime/src/preview-ports.ts). Never wakes the computer.
 */
export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const { agentId } = await params;
  const body = (await req.json().catch(() => null)) as { port?: unknown; thread?: unknown; live?: unknown } | null;
  const port = body?.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535) {
    return NextResponse.json({ error: "port must be a port number" }, { status: 400, headers: NO_STORE });
  }
  const access = await chatServersAccess(agentId, body?.thread);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });
  // `live`: pressed in a tab whose live view is connected, so the computer is up (see the list route).
  const awake = body?.live === true;
  const { supported, programs } = await chatServers(access, { awake });
  if (!supported) return NextResponse.json({ stopped: false, supported: false }, { headers: NO_STORE });
  if (!programs.some((program) => program.port === port)) {
    return NextResponse.json({ stopped: false, supported: true }, { headers: NO_STORE });
  }
  const answer = await stopRuntimeProgram(access.tenantId, { port, agentSlug: access.agentSlug, awake });
  return NextResponse.json(answer, { headers: NO_STORE });
}
