import "server-only";

import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import type { FeedChannelRow } from "@/lib/supabase/types";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Access resolution for the HQ feed. The feed is workspace-public
 * (docs/plans/hq-channels.md): being a member of the tenant is the whole
 * read/write story, so this is deliberately far thinner than
 * `resolveProjectAccess` — no membership lookup, no per-surface roles.
 * Managing a channel (rename / purpose / archive) is the creator or a
 * workspace owner/admin; `canManageChannel` answers that per channel row.
 */
export type FeedAccess = {
  tenantId: string;
  tenantSlug: string;
  userId: string;
  userEmail: string | null;
  role: "owner" | "admin" | "member";
  isAdmin: boolean;
};

export type ResolveFeedResult =
  | { ok: true; access: FeedAccess }
  | { ok: false; response: NextResponse };

export async function resolveFeedAccess(): Promise<ResolveFeedResult> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: tenant.error }, { status: tenant.status }),
    };
  }
  const isAdmin = tenant.role === "owner" || tenant.role === "admin";
  return {
    ok: true,
    access: {
      tenantId: tenant.tenantId,
      tenantSlug: tenant.tenantSlug,
      userId: tenant.userId,
      userEmail: tenant.userEmail,
      role: tenant.role,
      isAdmin,
    },
  };
}

export function canManageChannel(access: FeedAccess, channel: FeedChannelRow): boolean {
  return access.isAdmin || channel.created_by === access.userId;
}
