import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { isMacFolder } from "@/lib/chat/coding-repository";
import { checkMacCodingWorktree, macCodingFolders, macCodingSecret } from "@/lib/local/coding-folder";
import { CODING_GRANT_TTL_MS, isChatId, isWorktreeName, signCodingGrant } from "@/lib/local/coding-folder-grant";
import { isLocalEdition } from "@/lib/local-edition";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * POST /api/runtime/mac-folder/grant
 *
 * The Mac app only. A coding agent's turn asks to work in a folder on the
 * person's Mac (the `mac_folder_open` tool), and gets a signed pass its
 * `claude` / `codex` commands then present to `/api/runtime/mac-folder/run`.
 *
 * Who gets one, checked here and not in the agent computer:
 *   - the turn acts for a person (`userId`), so never a chat channel, a
 *     visitor or a client's conversation, which act for nobody;
 *   - that person is the owner of this agent computer: it is their Mac;
 *   - the folder is one they picked in the Finder for this agent. The Mac app
 *     keeps that list where nothing in the VM can change it, and checks it
 *     again when a run starts;
 *   - a `worktree`, when the agent names one, is a git worktree of that
 *     folder the Mac app can start runs in: asked of the Mac app here, before
 *     the pass is given, and again before each run. An app that cannot
 *     (older than worktrees) refuses, so no run quietly starts in the folder.
 *
 * Body: { tenantId, agentSlug, userId, folder, threadId?, worktree? }
 *       (`threadId`, the turn's chat, only marks what the run starts, so
 *       the chat list can show a dev server on its chat; `worktree` is the
 *       name of the worktree's folder, never a path)
 * 200:  { ok: true, grant, expiresAt, worktree? } | { ok: false, code, message }
 *       (`message` is written for the agent to act on; `worktree` repeats the
 *       one signed into the pass, so the agent computer can tell an app from
 *       before worktrees, which would sign a pass for the folder instead)
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

function refuse(code: string, message: string) {
  return NextResponse.json({ ok: false, code, message }, { headers: NO_STORE });
}

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as
    | { tenantId?: unknown; agentSlug?: unknown; userId?: unknown; folder?: unknown; threadId?: unknown; worktree?: unknown }
    | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const agentSlug = typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!agentSlug) {
    return NextResponse.json({ error: "agentSlug required" }, { status: 400, headers: NO_STORE });
  }

  const secret = isLocalEdition() ? macCodingSecret() : null;
  if (!secret) {
    return refuse(
      "not_available",
      "Working in a folder on the person's Mac is only available in the Agent OS app on a Mac. Here, work in this agent computer as usual.",
    );
  }
  const userId = typeof body?.userId === "string" && UUID_RE.test(body.userId) ? body.userId : null;
  if (!userId) {
    return refuse(
      "not_from_the_app",
      "A folder on the Mac can only be worked in when the Mac's owner asks in the Agent OS app's own chat. This turn did not come from there, so work in this agent computer instead, and say so.",
    );
  }
  const folder = isMacFolder(body?.folder) ? body.folder : null;
  if (!folder) {
    return refuse("bad_folder", "`folder` must be the full path of the folder on the Mac, as the message gives it.");
  }
  const worktree = body?.worktree === undefined || body.worktree === null || body.worktree === "" ? undefined : body.worktree;
  if (worktree !== undefined && !isWorktreeName(worktree)) {
    return refuse(
      "bad_worktree",
      "`worktree` must be only the name of the worktree's folder, like project-feature (letters, digits, dots, dashes and underscores), never a path. Nothing was opened.",
    );
  }

  const admin = supabaseAdmin();
  const { data: membership, error } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  if (membership?.role !== "owner") {
    return refuse(
      "not_the_owner",
      "Only the owner of this Mac's agent computer can have an agent work in a folder on the Mac.",
    );
  }
  const agent = await resolveConnectionAgent(tenantId, agentSlug).catch(() => null);
  if (!agent) return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });

  const approved = await macCodingFolders(agentSlug);
  if (!approved.ok) return NextResponse.json(approved, { headers: NO_STORE });
  if (!approved.folders.includes(folder)) {
    return refuse(
      "not_approved",
      `The person has not chosen ${folder} for this agent on this Mac. Ask them to pick it with the folder button beside the message box ("Choose a folder on this Mac…"), then send the message again. Do not work on a copy instead unless they ask for that.`,
    );
  }

  if (worktree) {
    const checked = await checkMacCodingWorktree({ agentSlug, folder, worktree });
    if (!checked.ok) return NextResponse.json(checked, { headers: NO_STORE });
  }

  const expiresAt = Date.now() + CODING_GRANT_TTL_MS;
  const threadId = isChatId(body?.threadId) ? body.threadId.toLowerCase() : undefined;
  const grant = signCodingGrant(
    { tenantId, agentSlug, userId, folder, exp: expiresAt, ...(threadId ? { threadId } : {}), ...(worktree ? { worktree } : {}) },
    secret,
  );
  return NextResponse.json(
    { ok: true, grant, expiresAt, ...(worktree ? { worktree } : {}) },
    { headers: NO_STORE },
  );
}
