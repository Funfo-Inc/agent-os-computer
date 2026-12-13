import "server-only";

import { resolveAuthedUser, currentTenant } from "@/lib/api/current-tenant";
import { isEmbedVisitor } from "@/lib/embed/visitor-server";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Enable after the schema and the additive project capabilities are deployed. */
export function memberOnboardingEnabled(): boolean {
  return process.env.MEMBER_ONBOARDING_ENABLED === "true";
}

export async function onboardingCaller() {
  const identity = await resolveAuthedUser();
  // Embedded visitors do not get personal agents/projects or a product tour.
  if (!identity || identity.isBearer)
    return { ok: false as const, status: 401, error: "unauthenticated" };
  if (identity.user.is_anonymous)
    return { ok: false as const, status: 403, error: "onboarding_unavailable" };
  const tenant = await currentTenant();
  if (!tenant.ok) return tenant;
  const metadata = identity.user.user_metadata as Record<
    string,
    unknown
  > | null;
  // Only the embed's own agent computer: an embed account invited elsewhere is
  // an ordinary member there and gets the same welcome as anyone. Decided by
  // the embed mapping row, not only the stamp in the account's own metadata.
  if (
    await isEmbedVisitor({
      tenantId: tenant.tenantId,
      tenantSlug: tenant.tenantSlug,
      userId: tenant.userId,
      userMetadata: metadata,
    })
  )
    return { ok: false as const, status: 403, error: "onboarding_unavailable" };
  return { ...tenant, locale: normalizeLocale(metadata?.locale) };
}

/** Persist intent before best-effort setup; first product entry resumes it. */
export async function recordMemberOnboardingIntent(input: {
  tenantId: string;
  userId: string;
  locale: Locale;
}): Promise<void> {
  if (!memberOnboardingEnabled()) return;
  const { error } = await supabaseAdmin().from("member_onboardings").upsert(
    {
      tenant_id: input.tenantId,
      user_id: input.userId,
      locale: input.locale,
    },
    { onConflict: "tenant_id,user_id", ignoreDuplicates: true },
  );
  if (error) throw new Error(error.message);
}

/**
 * What a brand-new agent computer's creator gets beyond the default roster.
 * With the member rollout on, the same durable intent as an invitee. Otherwise
 * nothing is seeded: the owner setup wizard and the HQ-home checklist (with
 * its one-click templates) replaced the "Welcome to Agent OS" project. Agent
 * computers that already have one keep it as an ordinary project.
 */
export async function seedNewMemberWelcome(input: {
  tenantId: string;
  userId: string;
  locale: Locale;
}) {
  if (memberOnboardingEnabled()) {
    await recordMemberOnboardingIntent(input);
  }
}
