import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import {
  RUNTIME_EMAIL_WINDOW_MS,
  platformSenderAddress,
  runtimeEmailFromName,
  runtimeEmailLimitError,
  runtimeEmailUsage,
} from "@/lib/email/runtime-send-limits";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const RESEND_EMAILS_API = "https://api.resend.com/emails";
// Resend rejects emails with more than 50 recipients across to/cc/bcc.
const MAX_RECIPIENTS = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/runtime/email/send
 *
 * Runtime-only endpoint behind the `send_email` agent tool. The runtime calls
 * this so outbound mail goes through the platform's Resend account — the key
 * stays in the control-plane env and never reaches tenant runtimes (same
 * split as /api/runtime/drive/init).
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret, same shape as
 * /api/runtime/drive/init.
 *
 * Body: {
 *   tenantId: string,
 *   agentSlug?: string,   // used for the From display name
 *   to: string[], subject: string, text: string,
 *   html?: string, cc?: string[], bcc?: string[], replyTo?: string,
 * }
 *
 * Response: { id, from, to, subject }
 *
 * Limits: an agent computer may send a fixed number of messages and reach a
 * fixed number of recipients in 24 hours (`runtime-send-limits.ts`); past
 * that the answer is 429 with a sentence for the agent. The send is written
 * to the log BEFORE it leaves, so every message is counted and attributable:
 * if the log can't be written, nothing is sent.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    to?: unknown;
    subject?: unknown;
    text?: unknown;
    html?: unknown;
    cc?: unknown;
    bcc?: unknown;
    replyTo?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const subject = stringValue(body.subject);
  const text = typeof body.text === "string" && body.text.length > 0 ? body.text : null;
  const to = emailList(body.to);
  const cc = emailList(body.cc);
  const bcc = emailList(body.bcc);
  const replyTo = stringValue(body.replyTo);
  const html = typeof body.html === "string" && body.html.length > 0 ? body.html : null;
  const agentSlug = stringValue(body.agentSlug);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const env = serverEnv();
  const senderAddress = platformSenderAddress(env.resendFromEmail);
  if (!env.resendApiKey || !senderAddress) {
    return NextResponse.json(
      { error: "the email service is not configured on this deployment" },
      { status: 503, headers: NO_STORE },
    );
  }
  if (!to || to.length === 0) {
    return NextResponse.json(
      { error: "to must be a non-empty array of valid email addresses" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!subject || !text) {
    return NextResponse.json(
      { error: "subject and text are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (cc === null) {
    return NextResponse.json({ error: "cc contains an invalid email address" }, { status: 400, headers: NO_STORE });
  }
  if (bcc === null) {
    return NextResponse.json({ error: "bcc contains an invalid email address" }, { status: 400, headers: NO_STORE });
  }
  if (replyTo && !EMAIL_RE.test(replyTo)) {
    return NextResponse.json({ error: "replyTo is not a valid email address" }, { status: 400, headers: NO_STORE });
  }
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) {
    return NextResponse.json(
      { error: `at most ${MAX_RECIPIENTS} recipients are allowed across to/cc/bcc` },
      { status: 400, headers: NO_STORE },
    );
  }

  // The gateway secret is platform-wide, so pin the tenantId to a real tenant
  // and resolve the agent's display name for the From header in one pass.
  const admin = supabaseAdmin();
  const { data: tenant, error: tenantError } = await admin
    .from("tenants")
    .select("id, name")
    .eq("id", tenantId)
    .maybeSingle();
  if (tenantError) {
    return NextResponse.json({ error: tenantError.message }, { status: 500, headers: NO_STORE });
  }
  if (!tenant) {
    return NextResponse.json({ error: "unknown tenant" }, { status: 404, headers: NO_STORE });
  }

  let agentName: string | null = null;
  if (agentSlug) {
    const { data: agent } = await admin
      .from("agents")
      .select("name")
      .eq("tenant_id", tenantId)
      .eq("slug", agentSlug)
      .maybeSingle();
    agentName = stringValue(agent?.name);
  }
  const from = `${runtimeEmailFromName(agentName)} <${senderAddress}>`;

  // The limit, counted from the log. Two requests at the same moment can both
  // pass this read, so the ceiling can be passed by the number of sends in
  // flight; it is a brake on abuse, not an exact quota.
  const recipientCount = to.length + cc.length + bcc.length;
  const { data: recent, error: recentError } = await admin
    .from("runtime_email_sends")
    .select("recipient_count")
    .eq("tenant_id", tenantId)
    .gt("created_at", new Date(Date.now() - RUNTIME_EMAIL_WINDOW_MS).toISOString())
    .limit(1000);
  if (recentError) {
    return NextResponse.json({ error: "email is unavailable right now; try again" }, { status: 503, headers: NO_STORE });
  }
  const limitError = runtimeEmailLimitError(runtimeEmailUsage(recent ?? []), recipientCount);
  if (limitError) {
    console.warn(`[/api/runtime/email/send] tenant=${tenantId} agent=${agentSlug ?? "-"} over the send limit`);
    return NextResponse.json({ error: limitError }, { status: 429, headers: NO_STORE });
  }

  // Log first: mail from the shared address must be attributable per agent
  // computer and counted against the limit, so a send with no row must not
  // exist. The row is removed again if the provider refuses the message.
  const { data: logged, error: logError } = await admin
    .from("runtime_email_sends")
    .insert({
      tenant_id: tenantId,
      agent_slug: agentSlug,
      recipients: { to, cc, bcc },
      recipient_count: recipientCount,
      subject,
      provider_message_id: "",
    })
    .select("id")
    .single();
  if (logError || !logged) {
    console.error(
      `[/api/runtime/email/send] tenant=${tenantId} could not log the send, nothing sent: ${logError?.message ?? "no row"}`,
    );
    return NextResponse.json({ error: "email is unavailable right now; try again" }, { status: 503, headers: NO_STORE });
  }

  const response = await fetch(RESEND_EMAILS_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to,
      subject,
      text,
      ...(html ? { html } : {}),
      ...(cc.length ? { cc } : {}),
      ...(bcc.length ? { bcc } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
  }).catch(() => null);
  if (!response) {
    // Never reached the mail service: nothing left, so nothing to count.
    await admin.from("runtime_email_sends").delete().eq("id", logged.id);
    return NextResponse.json({ error: "email send failed: the mail service could not be reached" }, { status: 502, headers: NO_STORE });
  }
  const result = (await response.json().catch(() => null)) as
    | { id?: unknown; message?: unknown }
    | null;

  if (!response.ok) {
    const detail = typeof result?.message === "string" ? result.message : `HTTP ${response.status}`;
    // Auth/config failures are the operator's problem, not the agent's — keep
    // provider specifics out of what flows back into agent context.
    const sendError =
      response.status === 401 || response.status === 403
        ? "the email service rejected the platform credentials; contact the operator"
        : `email send failed: ${detail}`;
    console.error(
      `[/api/runtime/email/send] tenant=${tenantId} agent=${agentSlug ?? "-"} status=${response.status} ${detail}`,
    );
    // Nothing left, so nothing to count.
    await admin.from("runtime_email_sends").delete().eq("id", logged.id);
    return NextResponse.json({ error: sendError }, { status: 502, headers: NO_STORE });
  }

  const id = typeof result?.id === "string" ? result.id : "";
  // Best-effort: the row already exists and is what counts.
  if (id) {
    const { error: stampError } = await admin
      .from("runtime_email_sends")
      .update({ provider_message_id: id })
      .eq("id", logged.id);
    if (stampError) {
      console.error(
        `[/api/runtime/email/send] tenant=${tenantId} send id=${id} sent but the message id was not saved: ${stampError.message}`,
      );
    }
  }
  return NextResponse.json({ id, from, to, subject }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** Returns the validated list, [] for undefined, or null when invalid. */
function emailList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !EMAIL_RE.test(entry.trim())) return null;
    out.push(entry.trim());
  }
  return out;
}
