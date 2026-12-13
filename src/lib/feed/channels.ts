import "server-only";

import { isLocalEdition } from "@/lib/local-edition";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * The channel every workspace feed opens on, created on demand (see
 * `ensureDefaultFeedChannel`). Named `public` — it says what the space IS
 * (workspace-public), where `general` only said what it wasn't about.
 * Pre-rename tenants were migrated in 20260818090000_feed_default_channel_public.
 */
export const DEFAULT_FEED_CHANNEL_SLUG = "public";

const SLUG_MAX = 48;

/**
 * Derive a `#handle` from a display name. Unicode names (Japanese, Chinese)
 * have no ASCII-kebab form, so they fall back to a short random handle rather
 * than an empty one — the display name still carries the meaning, and the slug
 * only has to be stable and unique within the workspace.
 */
export function feedChannelSlug(name: string, fallbackSeed = ""): string {
  const cleaned = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  if (cleaned && /^[a-z0-9]/.test(cleaned)) return cleaned;
  const seed = fallbackSeed || Math.random().toString(36).slice(2);
  return `channel-${seed.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8) || "1"}`;
}

/** Append `-2`, `-3`, … until the slug is free inside the workspace. */
export async function uniqueFeedChannelSlug(
  admin: SupabaseAdmin,
  tenantId: string,
  base: string,
): Promise<string> {
  const { data } = await admin
    .from("feed_channels")
    .select("slug")
    .eq("tenant_id", tenantId)
    .like("slug", `${base}%`);
  const taken = new Set((data ?? []).map((row) => (row as { slug: string }).slug));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 500; n += 1) {
    const candidate = `${base.slice(0, SLUG_MAX - 4)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, SLUG_MAX - 8)}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * The workspace's default channel, creating it if the tenant predates the feed
 * or was created through a path that doesn't seed one. A local edition is the
 * exception: it returns the one it has, and makes none. The unique partial
 * index on `is_default` makes the race benign: a concurrent insert loses, and
 * we re-read the winner.
 */
export async function ensureDefaultFeedChannel(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<FeedChannelRow | null> {
  const { data: existing } = await admin
    .from("feed_channels")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("is_default", true)
    .maybeSingle();
  if (existing) return existing as FeedChannelRow;

  // The default group is the one place everybody on a team can post. A local
  // edition has one person, so nothing makes one for it: its groups are the
  // ones that person creates, each with the agents they pick.
  if (isLocalEdition()) return null;

  const { data: created } = await admin
    .from("feed_channels")
    .insert({
      tenant_id: tenantId,
      slug: DEFAULT_FEED_CHANNEL_SLUG,
      name: DEFAULT_FEED_CHANNEL_SLUG,
      is_default: true,
    })
    .select("*")
    .maybeSingle();
  if (created) return created as FeedChannelRow;

  // Lost the race (or the slug was already taken by a non-default channel) —
  // whatever is there now is the workspace's default.
  const { data: after } = await admin
    .from("feed_channels")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (after as FeedChannelRow | null) ?? null;
}

/** Load one channel, scoped to its tenant. */
export async function loadFeedChannel(
  admin: SupabaseAdmin,
  tenantId: string,
  channelId: string,
): Promise<FeedChannelRow | null> {
  const { data } = await admin
    .from("feed_channels")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("id", channelId)
    .maybeSingle();
  return (data as FeedChannelRow | null) ?? null;
}

/** Bump the channel's activity stamp. Best-effort: it only drives list ordering. */
export async function touchFeedChannel(
  admin: SupabaseAdmin,
  channelId: string,
  at: string,
): Promise<void> {
  await admin.from("feed_channels").update({ last_message_at: at }).eq("id", channelId);
}
