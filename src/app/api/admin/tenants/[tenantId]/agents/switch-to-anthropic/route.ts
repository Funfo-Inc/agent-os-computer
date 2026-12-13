import { NextResponse } from "next/server";

import { moveWorkspaceAgentsToAnthropic } from "@/lib/api/anthropic-agent-migration";
import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { isLocalEdition } from "@/lib/local-edition";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// One save per agent on the agent computer.
export const maxDuration = 300;

/**
 * POST: local edition only. Moves the agent computer's agents onto Anthropic
 * models when an Anthropic key is the one way they can run: every `openai/*`
 * agent goes to the Claude model of the same tier, and agents added later are
 * born there (`moveWorkspaceAgentsToAnthropic`).
 *
 * The Mac app's welcome calls it when a person leaves the model step with
 * only an Anthropic key saved. Safe to call again, and safe to call when it
 * does not apply: with an OpenAI key or a ChatGPT plan, or with no Anthropic
 * key, nothing moves and the answer says why (`skipped`).
 *
 * 200: `{ migrated, total, failed, skipped? }`. Answers 404 anywhere but a
 * local edition: the cloud's agent computers get their models when they are
 * created.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  if (!isLocalEdition()) return jsonError("not found", 404);
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await moveWorkspaceAgentsToAnthropic(tenantId), { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}
