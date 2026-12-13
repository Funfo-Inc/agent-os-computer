import { NextResponse, after } from "next/server";

import { migrateWorkspaceAgentsToCodex } from "@/lib/api/codex-agent-migration";
import { planCodexSpecialistAutoEnable } from "@/lib/api/codex-specialist-auto-enable";
import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { normalizeLocale } from "@/lib/i18n/locales";
import { supabaseServer } from "@/lib/supabase/server";
import { codexCliAccount } from "@/lib/local/codex-cli";
import { isLocalEdition } from "@/lib/local-edition";
import {
  checkCodexConnection,
  connectCodexFromCli,
  disconnectCodex,
  getCodexStatus,
  startCodexConnect,
  submitCodexCode,
} from "@/lib/serverless/codex-oauth";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// PUT hands the Codex specialist's install to `after()`, which keeps the
// function alive past the response for as long as an install can take on a
// cold agent computer — the same envelope as the runtime-tool install route.
export const maxDuration = 800;

/**
 * Tenant-facing management of the workspace's BYO ChatGPT (Codex) subscription.
 * Admin+ only — binds an OpenAI account to the whole workspace. The whole flow
 * runs in the authenticated web session (paste-code), so no pairing code.
 *
 *   GET    -> current connection status (for the settings card); `?verify=1`
 *             additionally proves the stored grant can mint a live access
 *             token (the keychain page uses this so an expired subscription
 *             shows "Action needed" when viewed, not when the next run dies).
 *             `?cli=1` on a local edition adds `codexCli`: whether the Codex
 *             CLI on the same machine is signed in to a ChatGPT plan
 *   POST   -> begin: returns the ChatGPT sign-in URL to open
 *   PUT    -> finish: body { pasted } = the redirect URL/code the user copied,
 *             or on a local edition { source: "codex-cli" } to use the Codex
 *             CLI's own sign-in with nothing to paste
 *   DELETE -> disconnect (drop stored tokens)
 */

export async function GET(
  req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  // Status is read-only and non-sensitive (connected? + masked email); any
  // member may read it so the agent model picker can gate codex/* options.
  // Mutations (POST/PUT/DELETE) below still require admin. The verify pass
  // stays member-safe too: it exercises the same token mint every agent run
  // performs and returns nothing beyond the status fields.
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;

  const query = new URL(req.url).searchParams;
  const verify = query.get("verify") === "1";
  try {
    const full = verify ? await checkCodexConnection(tenantId) : await getCodexStatus(tenantId);
    // The account's email is whose ChatGPT plan pays for the workspace: an
    // owner or admin, who connected it and can change it, sees it whole; a
    // member sees it masked; an embed visitor, an outsider, not at all.
    const canManage = guard.role === "owner" || guard.role === "admin";
    const status = canManage
      ? full
      : { ...full, accountEmail: guard.isEmbedViewer ? null : maskEmail(full.accountEmail) };
    if (canManage && query.get("cli") === "1" && isLocalEdition()) {
      return NextResponse.json({ ...status, codexCli: await codexCliAccount() }, { headers: NO_STORE_HEADERS });
    }
    return NextResponse.json(status, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}

/** `sam@example.com` → `s***@example.com`. */
function maskEmail(email: string | null): string | null {
  if (!email) return email;
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  try {
    return NextResponse.json(await startCodexConnect({ tenantId }), { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const body = (await req.json().catch(() => null)) as { pasted?: unknown; source?: unknown } | null;
  const fromCli = body?.source === "codex-cli";
  const pasted = typeof body?.pasted === "string" ? body.pasted : "";
  if (!fromCli && !pasted.trim()) return jsonError("paste the URL you were redirected to", 400);

  try {
    const result = fromCli
      ? await connectCodexFromCli({ tenantId })
      : await submitCodexCode({ tenantId, pasted });
    if (!result.ok) return jsonError(result.error, result.status);

    // Connecting is enough — move the existing roster onto the subscription now
    // so there's no separate "switch agents to ChatGPT" step. The connection
    // itself already succeeded; migration is best-effort and its outcome (incl.
    // any per-agent failures) is surfaced to the UI, which offers a retry.
    let migration = null;
    try {
      migration = await migrateWorkspaceAgentsToCodex(tenantId);
    } catch {
      migration = null;
    }

    // Connecting also brings the coding agent that runs on the subscription:
    // the Codex specialist is installed for the connecting admin in the
    // background (codex-specialist-auto-enable.ts). Best-effort like the
    // migration — the connection is already stored, and the hub's "Hire"
    // remains the manual path for every skip.
    let specialist = null;
    try {
      // The seeded agent is rendered in the connecting admin's language.
      const sb = await supabaseServer();
      const {
        data: { user },
      } = await sb.auth.getUser();
      const plan = await planCodexSpecialistAutoEnable({
        tenantId,
        userId: guard.userId,
        locale: normalizeLocale(user?.user_metadata?.locale),
      });
      specialist = plan.result;
      if (plan.run) after(plan.run);
    } catch (err) {
      console.error(`[codex-oauth] ${tenantId} specialist auto-enable failed`, err);
      specialist = null;
    }
    return NextResponse.json({ ok: true, migration, specialist }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  try {
    await disconnectCodex(tenantId);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}
