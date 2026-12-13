import { NextResponse, type NextRequest } from "next/server";

import { requireTenantMember } from "@/lib/api/tenant-route-guard";
import { isMacFolder } from "@/lib/chat/coding-repository";
import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { REMOTE_PASS_COOKIE, askMacFolders, type MacFolderAction } from "@/lib/local/mac-folders";

/**
 * POST /api/local/mac-folders
 *
 * The Mac app only, in a browser that came in by its remote entrance: pick the
 * folders on the Mac a coding agent works in, as the window's Finder dialog
 * does at the Mac itself (docs/mac-coding-folder.md, "From another device").
 *
 *   { action: "list" }                     every agent's folders
 *   { action: "browse", path?, hidden? }   the folders in one folder on the Mac
 *   { action: "add", agent, folder }       put one on an agent's list
 *   { action: "remove", agent, folder }    take one off it
 *
 * The Mac app decides, against the session the remote entrance gave this
 * browser once the Mac approved it (local/mac/vm/Sources/agentos-vm/MacFolders.swift).
 * The entrance sends the session on to this path and no other (remote_entrance.lua).
 * Here: the owner of this Mac's agent computer, in the app's own page.
 *
 * 200: what the Mac app answers; `{ ok: false, code: "no_pass" }` where there
 * is no pass (the Mac's own window, which has its Finder dialog instead).
 * 404 anywhere but the Mac app, like the other `/api/local` routes.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const ACTIONS: readonly MacFolderAction[] = ["list", "browse", "add", "remove"];
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

/**
 * Asked by the app's own page, not by a page of another site or a file opened
 * in a sandbox (which the browser says is "cross-site" or gives no origin of
 * its own). A browser too old to say leaves the Origin check.
 */
function fromThePage(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const target = localRuntimeTarget();
  if (!target) return NextResponse.json({ error: "no agent computer yet" }, { status: 404, headers: NO_STORE });
  if (!fromThePage(request)) return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  const guard = await requireTenantMember(target.tenantId, "owner");
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as
    | { action?: unknown; agent?: unknown; folder?: unknown; path?: unknown; hidden?: unknown }
    | null;
  const action = ACTIONS.find((known) => known === body?.action);
  if (!action) return NextResponse.json({ error: "unknown action" }, { status: 400, headers: NO_STORE });

  const pass = request.cookies.get(REMOTE_PASS_COOKIE)?.value;
  if (!pass) return NextResponse.json({ ok: false, code: "no_pass" }, { headers: NO_STORE });

  switch (action) {
    case "list":
      return NextResponse.json(await askMacFolders("list", pass), { headers: NO_STORE });
    case "browse": {
      const path = typeof body?.path === "string" && body.path.length <= 1024 ? body.path : undefined;
      return NextResponse.json(
        await askMacFolders("browse", pass, { ...(path ? { path } : {}), hidden: body?.hidden === true }),
        { headers: NO_STORE },
      );
    }
    default: {
      const agent = typeof body?.agent === "string" && SLUG_RE.test(body.agent) ? body.agent : null;
      const folder = isMacFolder(body?.folder) ? body.folder : null;
      if (!agent || !folder) {
        return NextResponse.json({ error: "agent and folder required" }, { status: 400, headers: NO_STORE });
      }
      return NextResponse.json(await askMacFolders(action, pass, { agent, folder }), { headers: NO_STORE });
    }
  }
}
