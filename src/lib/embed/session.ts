import "server-only";

import { randomBytes } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import { publicEnv } from "@/env";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  devLocalhostOrigins,
  getEmbedConfigBySlug,
  getEmbedConfigByTenantId,
  type EmbedConfig,
} from "./config";
import { verifyEmbedUrl } from "./signing";

/**
 * The embed-session primitive: ensure a per-chain member user exists in the
 * embeddable workspace, mint a single-use render ticket, and (on redeem) mint a
 * cookie-free Supabase session. See docs/plans/workspace-embed-settings.md.
 *
 * The workspace is a normal tenant with an `embed_workspace_configs` row — it is
 * NEVER auto-created here; provisioning happens through the app + Settings →
 * Embed. Members are keyed by (tenant_id, email).
 */

const TICKET_TTL_MS = 60_000;

// --- per-person member user ------------------------------------------------

export type ChainMember = { userId: string };

/**
 * Resolve the embed member, creating it if missing. **Email is the identity** —
 * a store (chain) has many people, each their own isolated `role='member'` user.
 * Idempotent on (tenant_id, email).
 *
 * `chainId` is a grouping attribute (which store the person belongs to), not the
 * key: if a known email arrives with a different chainId (e.g. reassigned to
 * another store), we update the stored chain_id rather than create a new user.
 */
export async function ensureChainMember(
  config: EmbedConfig,
  chainId: string,
  email: string,
  locale: Locale,
): Promise<ChainMember> {
  const admin = supabaseAdmin();
  const normEmail = email.trim().toLowerCase();

  const { data: existing } = await admin
    .from("embed_chain_members")
    .select("user_id, chain_id")
    .eq("tenant_id", config.tenantId)
    .eq("email", normEmail)
    .maybeSingle();
  if (existing) {
    if (existing.chain_id !== chainId) {
      await admin
        .from("embed_chain_members")
        .update({ chain_id: chainId, updated_at: new Date().toISOString() })
        .eq("tenant_id", config.tenantId)
        .eq("email", normEmail);
    }
    // Re-assert workspace membership, not just the mapping. Removing a member
    // from Settings → Members deletes their `tenant_members` row but knows
    // nothing about this embed mapping — without this, a returning signed
    // visitor gets a session whose every workspace-scoped call 403s
    // ("workspace not found or you are not a member") while the shell itself
    // still renders: a half-broken page. The HOST is the authority on embed
    // access (it signs `source|email` per visit) — workspace-side removal is
    // NOT the revocation mechanism; stop signing that email or rotate the
    // secret to revoke. Same dup-tolerant insert as first provision.
    const remember = await admin
      .from("tenant_members")
      .insert({ tenant_id: config.tenantId, user_id: existing.user_id, role: "member" });
    if (remember.error && remember.error.code !== "23505") {
      throw new Error(`embed: member re-insert failed: ${remember.error.message}`);
    }
    return { userId: existing.user_id };
  }

  const userId = await ensureUser(normEmail, locale, config.tenantSlug);

  const member = await admin
    .from("tenant_members")
    .insert({ tenant_id: config.tenantId, user_id: userId, role: "member" });
  if (member.error && member.error.code !== "23505") {
    throw new Error(`embed: member insert failed: ${member.error.message}`);
  }

  // No agents are seeded here. The direct-agent embed page clones the linked
  // public agent on the member's "agree" (POST /api/embed/team/agents). This
  // avoids creating agents for drive-by page loads that never engage.

  const map = await admin.from("embed_chain_members").insert({
    tenant_id: config.tenantId,
    chain_id: chainId,
    user_id: userId,
    email: normEmail,
  });
  if (map.error && map.error.code !== "23505") {
    throw new Error(`embed: member mapping insert failed: ${map.error.message}`);
  }

  return { userId };
}

/**
 * Tear down a member's embed state when they are removed from the workspace —
 * the inverse of `ensureChainMember`. Deletes the (tenant, user) mapping rows
 * and clears the consent stamp, so a still-signed visitor re-provisions from
 * scratch on their next visit (fresh membership, intro dialog, fresh clone)
 * instead of resurrecting half of the old state. Their agents are NOT handled
 * here — the member-removal route already off-boards those
 * (`offboardMemberAgents`). Returns true when the user actually was an embed
 * member of this workspace.
 */
export async function offboardEmbedMember(
  tenantId: string,
  userId: string,
): Promise<boolean> {
  const admin = supabaseAdmin();
  const del = await admin
    .from("embed_chain_members")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .select("user_id");
  if (del.error) {
    throw new Error(`embed: offboard mapping delete failed: ${del.error.message}`);
  }
  const wasEmbedMember = (del.data?.length ?? 0) > 0;
  if (!wasEmbedMember) return false;

  // Clear the consent stamp so a re-provisioned visitor sees the intro dialog
  // again. Metadata lives on the auth user, but an embed user belongs to
  // exactly one workspace (`embed` is stamped with a single slug at creation),
  // so this can't clobber another workspace's consent. GoTrue merges metadata
  // top-level keys on update — null the key explicitly rather than omitting it.
  const { data: userData } = await admin.auth.admin.getUserById(userId);
  if ((userData.user?.user_metadata as Record<string, unknown> | undefined)?.embed_consented_at) {
    await admin.auth.admin.updateUserById(userId, {
      user_metadata: { embed_consented_at: null },
    });
  }
  return true;
}

// --- user helper -----------------------------------------------------------

/**
 * Find-or-create a Supabase auth user by email. Stamps `embed` with the
 * workspace slug (the wire `source`) so embed-mode least-privilege checks can
 * recognise the session, and the operator locale.
 */
async function ensureUser(
  email: string,
  locale: Locale,
  embedSlug: string,
): Promise<string> {
  const admin = supabaseAdmin();
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { locale, embed: embedSlug },
  });
  if (created.data?.user) return created.data.user.id;

  // Already registered: recover the id. listUsers is paginated; the embed user
  // space is small and we filter by email server-side.
  const existing = await findUserByEmail(email);
  if (existing) return existing.id;
  throw new Error(
    `embed: could not create or find user for ${email}: ${created.error?.message}`,
  );
}

async function findUserByEmail(
  email: string,
): Promise<{ id: string; embedSource: string | null } | null> {
  const admin = supabaseAdmin();
  const target = email.toLowerCase();
  // Scan pages until found (embed user counts are small).
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) return null;
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === target);
    if (hit) {
      const embed = (hit.user_metadata as Record<string, unknown> | undefined)?.embed;
      return { id: hit.id, embedSource: typeof embed === "string" ? embed : null };
    }
    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * True when `email` belongs to an existing Agent OS account that is NOT already an
 * embed member of this workspace — i.e. a real app user (likely in their own
 * workspace). Such an email must NOT be turned into an embed member: the account
 * is global, so framing it would run the embed AS that real (possibly admin)
 * identity. The caller should send them to the app to sign in instead.
 *
 * A known embed member (has an `embed_chain_members` row for this workspace)
 * returns false — reusing it across visits is correct. A brand-new email returns
 * false too (no account yet → safe to create as an embed member). An ORPHANED
 * embed user — created by this same source (`user_metadata.embed === sourceSlug`)
 * for a workspace that was since deleted and recreated under the same slug, so
 * its membership rows died with the old tenant but the auth user survived —
 * also returns false: it was never a real app account and holds no other
 * memberships, so re-adopting it is safe (ensureChainMember recreates the
 * membership rows against the new tenant id).
 */
export async function isExistingNonEmbedAccount(
  tenantId: string,
  email: string,
  sourceSlug: string,
): Promise<boolean> {
  const admin = supabaseAdmin();
  const normEmail = email.trim().toLowerCase();
  const { data: member } = await admin
    .from("embed_chain_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("email", normEmail)
    .maybeSingle();
  if (member) return false; // already a member of this workspace — fine to reuse
  const user = await findUserByEmail(normEmail);
  if (!user) return false; // no account yet — safe to create
  if (user.embedSource === sourceSlug) return false; // orphaned embed user of this source — re-adopt
  return true; // real account (or another source's embed user) — refuse
}

// --- tickets ---------------------------------------------------------------

export type Ticket = { id: string; expiresAt: string };

export async function mintTicket(
  source: string,
  tenantId: string,
  userId: string,
): Promise<Ticket> {
  const id = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TICKET_TTL_MS).toISOString();
  const { error } = await supabaseAdmin().from("embed_tickets").insert({
    id,
    source,
    tenant_id: tenantId,
    user_id: userId,
    expires_at: expiresAt,
  });
  if (error) throw new Error(`embed: ticket mint failed: ${error.message}`);
  return { id, expiresAt };
}

export type RedeemedTicket = {
  source: string;
  tenantId: string;
  userId: string;
};

/**
 * Consume a ticket exactly once. The update is conditional on `consumed_at is
 * null` and a future `expires_at`, so a replay or expired ticket returns null.
 */
export async function redeemTicket(id: string): Promise<RedeemedTicket | null> {
  const { data, error } = await supabaseAdmin()
    .from("embed_tickets")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", id)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("source, tenant_id, user_id")
    .maybeSingle();
  if (error || !data) return null;
  return { source: data.source, tenantId: data.tenant_id, userId: data.user_id };
}

// --- session minting (cookie-free) -----------------------------------------

export type EmbedSession = { accessToken: string; refreshToken: string };

/**
 * Mint a Supabase session for the chain user WITHOUT setting any cookie. Uses an
 * admin magic-link to obtain a one-time token, then verifies it on a cookie-free
 * anon client to get the access + refresh tokens, which the shell holds in
 * memory and sends as `Authorization: Bearer`.
 */
export async function mintEmbedSession(email: string): Promise<EmbedSession> {
  const admin = supabaseAdmin();
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const hashed = link.data?.properties?.hashed_token;
  if (link.error || !hashed) {
    throw new Error(`embed: generateLink failed: ${link.error?.message ?? "no token"}`);
  }

  const env = publicEnv();
  const anon = createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const verified = await anon.auth.verifyOtp({ token_hash: hashed, type: "magiclink" });
  const session = verified.data?.session;
  if (verified.error || !session) {
    throw new Error(`embed: verifyOtp failed: ${verified.error?.message ?? "no session"}`);
  }
  return { accessToken: session.access_token, refreshToken: session.refresh_token };
}

// --- render (redeem ticket → everything the shell needs) -------------------

export type EmbedRender = {
  source: string;
  workspaceSlug: string;
  /** The resolved embed member's Supabase user id. */
  userId: string;
  /**
   * The member's account email. Reused components resolve the member's own
   * workspace folder (`users/<sanitize(email)>`) from this, since inside the
   * iframe the shared `supabaseBrowser()` session is absent / the operator's.
   */
  userEmail: string;
  tenantId: string;
  locale: Locale;
  session: EmbedSession;
  allowedOrigins: string[];
  /**
   * Whether this member has already accepted the embed consent dialog
   * (`user_metadata.embed_consented_at`). The shell gates the workspace behind a
   * one-time "start using the agents" dialog when this is false.
   */
  consented: boolean;
};

/**
 * Redeem a render ticket and assemble what the `/embed/team/{handle}` shell
 * needs: the workspace slug, the operator locale, and a cookie-free Supabase
 * session. Returns null for a spent/expired/invalid ticket, or when the embed
 * config is missing/disabled (a clean kill switch — the shell renders "session
 * expired").
 */
export async function resolveEmbedRender(
  ticketId: string,
): Promise<EmbedRender | null> {
  const redeemed = await redeemTicket(ticketId);
  if (!redeemed) return null;
  const config = await getEmbedConfigByTenantId(redeemed.tenantId);
  if (!config || !config.enabled) return null;
  return buildRenderForMember(config, redeemed.userId);
}

/**
 * Resolve a directly-signed embed URL (`?email=&sig=`) — the one-step path with
 * no ticket and no provision round-trip. Verifies the HMAC over `source|email`
 * with the workspace secret, ensures the member exists, and mints the session
 * inline. Returns null (→ the shell shows "session expired") for a bad signature,
 * a missing/disabled config, or an email that already belongs to a real
 * (non-embed) Agent OS account.
 */
export async function resolveEmbedRenderSigned(params: {
  source: string;
  email: string;
  sig: string;
}): Promise<EmbedRender | null> {
  const email = params.email.trim();
  if (!email || !params.sig) return null;

  const config = await getEmbedConfigBySlug(params.source);
  if (!config || !config.enabled || !config.secret) return null;

  const verdict = verifyEmbedUrl({ source: params.source, email }, params.sig, config.secret);
  if (!verdict.ok) return null;

  // Never frame the embed AS a real (non-embed) Agent OS account — same guard the
  // provision path applies before minting a ticket.
  if (await isExistingNonEmbedAccount(config.tenantId, email, config.tenantSlug)) return null;

  const member = await ensureChainMember(config, "", email, normalizeLocale(undefined));
  return buildRenderForMember(config, member.userId);
}

/**
 * Shared render tail: given a resolved member, mint a cookie-free session and
 * assemble what the `/embed/team/{handle}` shell needs. Used by both the ticket
 * and the signed-URL paths.
 */
async function buildRenderForMember(
  config: EmbedConfig,
  userId: string,
): Promise<EmbedRender | null> {
  const admin = supabaseAdmin();
  const { data: userData } = await admin.auth.admin.getUserById(userId);
  const email = userData.user?.email;
  if (!email) return null;
  const locale = normalizeLocale(userData.user?.user_metadata?.locale);

  const consented = Boolean(
    (userData.user?.user_metadata as Record<string, unknown> | undefined)?.embed_consented_at,
  );

  const session = await mintEmbedSession(email);
  return {
    source: config.tenantSlug,
    workspaceSlug: config.tenantSlug,
    userId,
    userEmail: email,
    tenantId: config.tenantId,
    locale,
    session,
    // Dev-localhost is appended so the demo host frames a local workspace with
    // zero config; empty in production.
    allowedOrigins: [...new Set([...config.allowedOrigins, ...devLocalhostOrigins()])],
    consented,
  };
}
