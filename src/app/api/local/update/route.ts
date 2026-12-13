import { NextResponse, type NextRequest } from "next/server";

import { shouldBlockUpdate } from "@/lib/runtime/update-guard";
import { isLocalEdition } from "@/lib/local-edition";
import { localActiveWork as activeWork } from "@/lib/local/active-work";
import {
  applyLocalUpdate,
  checkLocalUpdate,
  localUpdateStatus,
  setLocalUpdateAutomatic,
} from "@/lib/local/update";
import { unseenUpdateNotes, type LocalUpdateAnswer, type LocalUpdateStatus } from "@/lib/local/update-status";
import { APP_RELEASE_NOTES } from "@/lib/release-notes";
import { RUNTIME_RELEASE_NOTES } from "@/lib/runtime/release-notes";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Local edition only: updating the Mac app from inside it.
 *
 * GET says where an update stands (`LocalUpdateStatus`) and, once there is
 * something to install, what a restart would end right now.
 *
 * POST passes one request on to the process that runs the VM:
 *   { action: "check" }                      look for a newer version now
 *   { action: "apply", force?: boolean }     install it (restarts Agent OS)
 *   { action: "automatic", automatic }       fetch new versions without asking
 *
 * Installing restarts everything, which ends every run in progress, so
 * `apply` is refused with 409 and the count while agents are working, unless
 * the person says `force`. The same gate as the cloud's "Update now"
 * (`update-guard.ts`).
 *
 * Answers 404 anywhere else, like the other `/api/local` routes.
 */
async function signedIn(): Promise<boolean> {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  return Boolean(user);
}

function installable(update: LocalUpdateStatus): boolean {
  return ["ready", "available", "downloading", "preparing", "failed"].includes(update.phase);
}

/**
 * A release lists its newest notes, many of which this copy already carries.
 * "What's new" is the rest: the ones written after this copy was built. Read
 * here, on the server, so the browser does not load every past note for it.
 */
function onlyNews(update: LocalUpdateStatus): LocalUpdateStatus {
  if (!update.latest) return update;
  const known = new Set([
    ...APP_RELEASE_NOTES.map((note) => note.id),
    ...RUNTIME_RELEASE_NOTES.map((note) => `computer-${note.version}`),
  ]);
  return { ...update, latest: { ...update.latest, notes: unseenUpdateNotes(update.latest.notes, known) } };
}

async function answerFor(update: LocalUpdateStatus): Promise<LocalUpdateAnswer> {
  return { update: onlyNews(update), activeWork: installable(update) ? await activeWork() : null };
}

export async function GET(): Promise<NextResponse> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!(await signedIn())) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await answerFor(await localUpdateStatus()), { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "The update status could not be read." },
      { status: 502, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!(await signedIn())) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }
  const body = (await request.json().catch(() => null)) as
    | { action?: unknown; force?: unknown; automatic?: unknown }
    | null;
  try {
    let update: LocalUpdateStatus;
    switch (body?.action) {
      case "check":
        update = await checkLocalUpdate();
        break;
      case "automatic":
        if (typeof body.automatic !== "boolean") {
          return NextResponse.json({ error: "automatic must be true or false" }, { status: 400, headers: NO_STORE });
        }
        update = await setLocalUpdateAutomatic(body.automatic);
        break;
      case "apply": {
        const work = await activeWork();
        if (work && shouldBlockUpdate(work, body.force === true)) {
          return NextResponse.json(
            { error: "Agents are working. Updating restarts Agent OS and ends every run in progress.", activeWork: work },
            { status: 409, headers: NO_STORE },
          );
        }
        update = await applyLocalUpdate();
        break;
      }
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(await answerFor(update), { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "The update could not be started." },
      { status: 502, headers: NO_STORE },
    );
  }
}
