import { NextResponse, type NextRequest } from "next/server";

import type { PreviewAnswer } from "@/lib/local/preview-programs";
import { chatServers, chatServersAccess } from "@/lib/runtime/agent-servers-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

/**
 * `GET /api/agents/<agent>/servers?thread=<chat>`: the servers the agent is
 * running that its browser in this chat can open, for the button beside the
 * address in the cloud's Browser tab: port, tool, how long each has run, the
 * memory it holds and when it stops by itself if nobody opens it
 * (apps/mastra-runtime/src/preview-idle-stop.ts). Who may ask, and which of
 * the agent's servers they see: agent-servers-access.ts.
 *
 * Looking never wakes the agent computer: asleep, it runs nothing, and the
 * list is empty. `live=1`: the tab's live view of the agent's browser is
 * connected, so the computer is up and is asked directly, without spending a
 * cloud host status call (agent-servers.ts, `runtimeRequest`). The tab asks
 * only then. `supported: false` from an agent computer before 0.386.0.
 */
export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const { agentId } = await params;
  const access = await chatServersAccess(agentId, req.nextUrl.searchParams.get("thread"));
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });
  const answer: PreviewAnswer = await chatServers(access, { awake: req.nextUrl.searchParams.get("live") === "1" });
  return NextResponse.json(answer, { headers: NO_STORE });
}
