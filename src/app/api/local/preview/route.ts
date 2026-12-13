import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { isLocalEdition } from "@/lib/local-edition";
import { readPreviewPrograms } from "@/lib/local/preview-bridge";
import { programChat, type PreviewAnswer } from "@/lib/local/preview-programs";
import { readRuntimePrograms } from "@/lib/runtime/agent-servers";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The programs agents are running on a port, for the Browser tab of a chat
 * in the Mac app, and for its chat list: which port each answers on on this
 * Mac, whose it is, since when, which chat it belongs to, the memory it
 * holds and when it stops by itself if nothing uses it. Only a local edition
 * has them; everywhere else this address does not exist (the cloud's Browser
 * tab asks `/api/agents/<agent>/servers`).
 *
 * The Mac app carries the agent computer's list on (Preview.swift) with only
 * the fields it knew when it was built, so the memory and the stop time of a
 * program inside the agent computer are read from the agent computer itself
 * and matched by port. A server on the Mac gets them from the Mac app.
 */
export async function GET(): Promise<Response> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });

  const [{ supported, programs }, inside] = await Promise.all([readPreviewPrograms(), readRuntimePrograms(tenant.tenantId)]);
  const insideByPort = new Map(inside.programs.map((program) => [program.port, program]));
  const slugs = [...new Set(programs.flatMap((program) => (program.agentSlug ? [program.agentSlug] : [])))];
  const names = new Map<string, string>();
  if (slugs.length > 0) {
    const { data } = await supabaseAdmin()
      .from("agents")
      .select("slug, name")
      .eq("tenant_id", tenant.tenantId)
      .in("slug", slugs);
    for (const row of (data ?? []) as { slug: string; name: string | null }[]) {
      if (row.name) names.set(row.slug, row.name);
    }
  }
  const answer: PreviewAnswer = {
    supported,
    programs: programs.map((program) => ({
      port: program.port,
      macPort: program.macPort ?? null,
      name: program.name,
      command: program.command,
      cwd: program.cwd ?? null,
      agentSlug: program.agentSlug ?? null,
      agentName: program.agentSlug ? (names.get(program.agentSlug) ?? null) : null,
      ...(program.onMac ? { onMac: true } : {}),
      startedAt: typeof program.startedAt === "number" ? program.startedAt : null,
      threadId: programChat(program),
      ...(program.onMac
        ? {
            memoryBytes: typeof program.memoryBytes === "number" ? program.memoryBytes : null,
            idleStopAt: typeof program.idleStopAt === "number" ? program.idleStopAt : null,
          }
        : {
            memoryBytes: insideByPort.get(program.port)?.memoryBytes ?? null,
            idleStopAt: insideByPort.get(program.port)?.idleStopAt ?? null,
          }),
    })),
  };
  return NextResponse.json(answer, { headers: NO_STORE });
}
