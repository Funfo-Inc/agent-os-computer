import { NextResponse, type NextRequest } from "next/server";

import { requireTenantMember } from "@/lib/api/tenant-route-guard";
import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { localActiveWork } from "@/lib/local/active-work";
import { chooseLocalSize, localSizeStatus, restartLocalAtSize } from "@/lib/local/size";
import { restartWaiting, type LocalSizeAnswer, type LocalSizeStatus } from "@/lib/local/size-status";
import { shouldBlockUpdate } from "@/lib/runtime/update-guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Local edition only: the size of the Mac app's VM, how many of the Mac's
 * processors and how much of its memory Agent OS may use
 * (`local/mac/vm/Sources/agentos-vm/Sizing.swift`).
 *
 * GET says where it stands (`LocalSizeAnswer`): `size` is null where there is
 * no size to change (no Mac app, or one from before sizes could be chosen).
 *
 * POST, the agent computer's owner only, as "Change size" in the cloud:
 *   { action: "choose", memoryGb }      the size the next start uses
 *   { action: "restart", force?: boolean }   restart Agent OS into it now
 *
 * Restarting ends every run in progress, so `restart` is refused with 409
 * and the count while agents are working, unless the person says `force`:
 * the same gate as installing an update.
 *
 * Answers 404 anywhere else, like the other `/api/local` routes.
 */
async function member(requiredRole: "member" | "owner") {
  const target = localRuntimeTarget();
  if (!target) return { ok: false as const, response: NextResponse.json({ error: "no agent computer yet" }, { status: 404, headers: NO_STORE }) };
  return await requireTenantMember(target.tenantId, requiredRole);
}

async function answerFor(size: LocalSizeStatus | null, canChange: boolean): Promise<LocalSizeAnswer> {
  return { size, canChange, activeWork: size && canChange && restartWaiting(size) ? await localActiveWork() : null };
}

function failed(error: unknown, fallback: string): NextResponse {
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallback },
    { status: 502, headers: NO_STORE },
  );
}

export async function GET(): Promise<Response> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const guard = await member("member");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await answerFor(await localSizeStatus(), guard.role === "owner"), { headers: NO_STORE });
  } catch (error) {
    return failed(error, "The size could not be read.");
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const guard = await member("owner");
  if (!guard.ok) return guard.response;
  const body = (await request.json().catch(() => null)) as
    | { action?: unknown; memoryGb?: unknown; force?: unknown }
    | null;
  try {
    switch (body?.action) {
      case "choose": {
        if (typeof body.memoryGb !== "number" || !Number.isInteger(body.memoryGb)) {
          return NextResponse.json({ error: "memoryGb must be a whole number" }, { status: 400, headers: NO_STORE });
        }
        return NextResponse.json(await answerFor(await chooseLocalSize(body.memoryGb), true), { headers: NO_STORE });
      }
      case "restart": {
        const work = await localActiveWork();
        if (work && shouldBlockUpdate(work, body.force === true)) {
          return NextResponse.json(
            { error: "Agents are working. Restarting Agent OS ends every run in progress.", activeWork: work },
            { status: 409, headers: NO_STORE },
          );
        }
        return NextResponse.json(await answerFor(await restartLocalAtSize(), true), { headers: NO_STORE });
      }
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400, headers: NO_STORE });
    }
  } catch (error) {
    return failed(error, "The size could not be changed.");
  }
}
