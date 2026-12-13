import "server-only";

import { type EncryptedEnvelope, decryptJson } from "@/lib/serverless/crypto";
import { supabaseAdmin } from "@/lib/supabase/server";

import { type EmbedConfig } from "./config-helpers";

/**
 * Per-workspace embed config loader (replaces the static Source registry,
 * src/lib/embed/sources.ts). Reads the `embed_workspace_configs` row, decrypts
 * the HMAC secret, and resolves the framing origins.
 *
 * See docs/plans/workspace-embed-settings.md.
 */

// Re-export the pure helpers so server code has a single import site.
export {
  type EmbedConfig,
  EMBED_SECRET_PREFIX,
  devLocalhostOrigins,
  generateEmbedSecret,
  isValidOrigin,
  maskSecret,
  normalizeOrigin,
} from "./config-helpers";

type TenantLite = { id: string; slug: string; name: string | null };

type ConfigRow = {
  enabled: boolean;
  secret_envelope: unknown;
  secret_generated_at: string | null;
  allowed_origins: string[] | null;
};

function decryptEnvelope(envelope: unknown): string | null {
  if (!envelope) return null;
  try {
    return decryptJson<string>(envelope as EncryptedEnvelope);
  } catch (err) {
    console.error("[embed/config] failed to decrypt embed secret", err);
    return null;
  }
}

async function loadConfigRow(tenantId: string): Promise<ConfigRow | null> {
  const { data } = await supabaseAdmin()
    .from("embed_workspace_configs")
    .select("enabled, secret_envelope, secret_generated_at, allowed_origins")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return (data as ConfigRow | null) ?? null;
}

async function buildConfig(
  tenant: TenantLite,
  row: ConfigRow | null,
): Promise<EmbedConfig | null> {
  if (!row) return null;

  // (The legacy env→DB lazy backfill for the first embed partner that used to
  // live here — two per-partner env vars — was retired once
  // that workspace moved to the DB config; it silently re-seeded stale env
  // origins whenever the stored list was emptied.)
  const resolved = {
    secret: decryptEnvelope(row.secret_envelope),
    origins: row.allowed_origins ?? [],
    secretGeneratedAt: row.secret_generated_at,
  };

  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantName: tenant.name,
    enabled: row.enabled,
    secret: resolved.secret,
    secretGeneratedAt: resolved.secretGeneratedAt,
    // The STORED origins exactly (so Settings shows what the operator entered).
    // Dev-localhost is appended by consumers that need it — resolveEmbedRender
    // for the shell, and the edge proxy for CSP.
    allowedOrigins: resolved.origins,
  };
}

/**
 * Resolve the embed config for a workspace slug (the wire `source`). Returns
 * null when the workspace doesn't exist or has no embed config row — callers
 * treat both as "unknown source".
 */
export async function getEmbedConfigBySlug(slug: string): Promise<EmbedConfig | null> {
  const { data: tenant } = await supabaseAdmin()
    .from("tenants")
    .select("id, slug, name")
    .eq("slug", slug)
    .maybeSingle();
  if (!tenant) return null;
  return buildConfig(tenant as TenantLite, await loadConfigRow(tenant.id));
}

/** Resolve the embed config for a tenant id (used after a ticket redeem). */
export async function getEmbedConfigByTenantId(
  tenantId: string,
): Promise<EmbedConfig | null> {
  const { data: tenant } = await supabaseAdmin()
    .from("tenants")
    .select("id, slug, name")
    .eq("id", tenantId)
    .maybeSingle();
  if (!tenant) return null;
  return buildConfig(tenant as TenantLite, await loadConfigRow(tenant.id));
}
