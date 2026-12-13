import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";

import { decryptJson, encryptJson, type EncryptedEnvelope } from "./crypto";

/**
 * Claude Code per-agent connection (control-plane half) — the credential that
 * powers the Claude Code specialist's `claude` CLI.
 *
 * Auth model: Anthropic prohibits third-party re-implementations of the Claude
 * subscription OAuth dance (server-side enforced since 2026-01 — tokens are
 * only honored when the genuine Claude Code client uses them), so this lane
 * does NOT run an OAuth flow. Instead the user runs the official
 * `claude setup-token` on their own machine (Claude Pro/Max), which walks the
 * browser consent and prints a long-lived OAuth token, and pastes that token
 * into the agent's connect card. The token is only ever consumed by the real
 * Claude Code CLI inside the tenant runtime — exactly the CI/headless use the
 * official flow exists for.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): connections belong to the
 * AGENT — rows keyed (tenant_id, provider='claude-code', agent_id), like
 * funfo-pos. Credential-paste flow: no pending state, no callback route, no
 * member fallback. There is deliberately NO server-side verification probe —
 * a direct Anthropic API call from our control plane is exactly what the
 * enforcement blocks — so connect validates the token's shape only, and a
 * dead token surfaces as an auth error on the agent's next `claude` run.
 *
 * The mint replays the stored token (setup-token credentials live ~1 year and
 * have no refresh half), mirroring the classic-OAuth-App branch of the GitHub
 * mint. `account_email` carries a masked hint (`…wxyz`) so the card and
 * checklist can show WHICH token is connected without storing it readably.
 */

const PROVIDER = "claude-code";

type CredsRow = Database["public"]["Tables"]["tenant_llm_oauth_creds"]["Row"];

/**
 * `claude setup-token` output: `sk-ant-` + a type tag (`oat01` today) + base62
 * body. Keep the tag loose — Anthropic has rotated tag names before — but
 * anchor the prefix and restrict the alphabet so a pasted API key, shell
 * fragment, or whole terminal line is rejected instead of stored.
 */
const TOKEN_RE = /^sk-ant-[A-Za-z0-9]{2,20}-[A-Za-z0-9_-]{20,512}$/;

/** Masked display hint for a stored token: `sk-ant-…wxyz`. */
function tokenHint(token: string): string {
  return `sk-ant-…${token.slice(-4)}`;
}

type StoredClaudeCodeCreds = {
  oauth_token?: string;
  connected_at?: string;
};

function decryptCreds(envelope: EncryptedEnvelope | null): StoredClaudeCodeCreds {
  if (!envelope) return {};
  try {
    return decryptJson<StoredClaudeCodeCreds>(envelope);
  } catch {
    // Wrong key / corrupted envelope: treat as empty so a reconnect can heal.
    return {};
  }
}

async function findAgentRow<Fields>(
  tenantId: string,
  agentId: string,
  select: string,
): Promise<Fields | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select(select)
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId)
    .maybeSingle<Fields>();
  if (error) throw new Error(`Claude Code connection lookup failed: ${error.message}`);
  return data ?? null;
}

// --- connect (paste + shape check) ------------------------------------------

export type ClaudeCodeConnectResult =
  | { ok: true; tokenHint: string }
  | { ok: false; status: 422; error: string };

export async function connectClaudeCode(input: {
  tenantId: string;
  agentId: string;
  /** Who pasted the token — audit stamp, same as the OAuth providers. */
  connectedBy: string;
  token: string;
}): Promise<ClaudeCodeConnectResult> {
  const token = input.token.trim();
  if (!TOKEN_RE.test(token)) {
    return {
      ok: false,
      status: 422,
      error:
        "That doesn't look like a Claude Code token. Run `claude setup-token` on your computer and paste the full token it prints (it starts with `sk-ant-`).",
    };
  }

  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .upsert(
      {
        tenant_id: input.tenantId,
        agent_id: input.agentId,
        // Legacy per-member key — always NULL for per-agent rows (freee precedent).
        owner_user_id: null,
        connected_by_user_id: input.connectedBy,
        provider: PROVIDER,
        oauth_data_enc: encryptJson({
          oauth_token: token,
          connected_at: new Date().toISOString(),
        } satisfies StoredClaudeCodeCreds),
        account_id: null,
        account_email: tokenHint(token),
        plan_type: null,
        status: "active",
        error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,provider,agent_id" },
    );
  if (error) throw new Error(`Claude Code connect failed: ${error.message}`);
  return { ok: true, tokenHint: tokenHint(token) };
}

// --- status ------------------------------------------------------------------

export type ClaudeCodeStatus = {
  status: "disconnected" | "active" | "error";
  /** Masked token hint (`sk-ant-…wxyz`), when connected. */
  tokenHint: string | null;
  error: string | null;
  connectedAt: string | null;
};

export async function getClaudeCodeStatus(
  tenantId: string,
  agentId: string,
): Promise<ClaudeCodeStatus> {
  const row = await findAgentRow<Pick<CredsRow, "status" | "account_email" | "error" | "updated_at">>(
    tenantId,
    agentId,
    "status, account_email, error, updated_at",
  );
  if (!row) {
    return { status: "disconnected", tokenHint: null, error: null, connectedAt: null };
  }
  return {
    status: row.status === "error" ? "error" : "active",
    tokenHint: row.account_email,
    error: row.error,
    connectedAt: row.updated_at,
  };
}

// --- disconnect ---------------------------------------------------------------

export async function disconnectClaudeCode(tenantId: string, agentId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId);
  if (error) throw new Error(`Claude Code disconnect failed: ${error.message}`);
}

// --- mint (runtime pulls the token for the agent's `claude` CLI) -------------

export type MintedClaudeCodeToken =
  | { ok: true; token: string; tokenHint: string }
  | { ok: false; status: number; error: string };

/**
 * Hand the stored token to the runtime for this agent. Setup-tokens are
 * long-lived with no refresh half, so this is a replay, not a refresh — when
 * the token eventually expires or is revoked, the CLI fails with an auth
 * error and the user reconnects with a fresh `claude setup-token`.
 */
export async function mintClaudeCodeToken(
  tenantId: string,
  agentId: string,
): Promise<MintedClaudeCodeToken> {
  const row = await findAgentRow<Pick<CredsRow, "id" | "oauth_data_enc" | "status">>(
    tenantId,
    agentId,
    "id, oauth_data_enc, status",
  );
  if (!row) return { ok: false, status: 404, error: "no Claude Code connection" };
  if (row.status !== "active") {
    return {
      ok: false,
      status: 409,
      error: "the Claude Code connection needs to be reconnected",
    };
  }
  const creds = decryptCreds(row.oauth_data_enc as EncryptedEnvelope | null);
  if (!creds.oauth_token) {
    return {
      ok: false,
      status: 409,
      error: "the Claude Code connection needs to be reconnected",
    };
  }
  return { ok: true, token: creds.oauth_token, tokenHint: tokenHint(creds.oauth_token) };
}
