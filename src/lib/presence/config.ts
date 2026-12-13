/**
 * Server-side switch for member online presence
 * (docs/plans/member-online-presence.md).
 *
 * `MEMBER_PRESENCE_ENABLED=true` turns the feature on; `MEMBER_PRESENCE_TENANTS`
 * narrows it to a pilot — a comma-separated list of agent computer slugs or
 * tenant ids. Left empty, every agent computer gets it once the flag is on.
 *
 * The page render (which decides whether the shell publishes and polls at all)
 * and `/api/member-presence` read the SAME function, so the two can't disagree
 * about a tenant. Rolling back is flipping the flag off: the route then answers
 * `{ enabled: false }` without touching the table, which also stops any tab
 * still running the old client.
 *
 * Deliberately free of `server-only` so the rules can be unit-tested; nothing
 * here is secret.
 */

type Env = Record<string, string | undefined>;

export function memberPresenceGloballyEnabled(env: Env = process.env): boolean {
  return env.MEMBER_PRESENCE_ENABLED === "true";
}

function pilotTenants(env: Env): Set<string> {
  return new Set(
    (env.MEMBER_PRESENCE_TENANTS ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function memberPresenceEnabledFor(
  tenant: { tenantId: string; tenantSlug: string },
  env: Env = process.env,
): boolean {
  if (!memberPresenceGloballyEnabled(env)) return false;
  const pilot = pilotTenants(env);
  if (pilot.size === 0) return true;
  return (
    pilot.has(tenant.tenantId.toLowerCase()) || pilot.has(tenant.tenantSlug.toLowerCase())
  );
}

/**
 * Which signed-in accounts count as people on the org chart. Mirrors the SQL
 * rule in `member_presence_touch` / `member_presence_snapshot` (and the
 * member-onboarding trigger): anonymous accounts and embed-provisioned
 * visitors (`user_metadata.embed`) are excluded. Bearer-authenticated callers
 * are rejected separately — that is a property of the request, not the account.
 */
export function isPresenceEligibleAccount(user: {
  is_anonymous?: boolean;
  user_metadata: unknown;
}): boolean {
  if (user.is_anonymous) return false;
  const metadata =
    user.user_metadata && typeof user.user_metadata === "object"
      ? (user.user_metadata as Record<string, unknown>)
      : {};
  return metadata.embed == null;
}
