import "server-only";

import { namesForActors, type NamedMember } from "@/lib/api/actor-names";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Display name for a user in agent-facing output: username → full_name → name →
 * the email's LOCAL PART (never the full address) → null.
 *
 * The email truncation is the point. Agent tools that expose the workspace
 * roster (`member_list`, `project_member_list`) deliberately hand the model
 * something human-readable with no address it could reprint into a chat, a
 * Page, or an outbound message.
 */
export async function agentSafeDisplayName(userId: string): Promise<string | null> {
  return (await ownerIdentity(userId)).displayName;
}

/**
 * Who a member is and what language they read, from ONE lookup.
 *
 * Every caller that renders stored copy for a member needs both — the name to
 * put on the thing and the locale to render it in (`ownedAgentName`,
 * `stampSpecialistProvenance`, the clone namer). Fetching them separately was
 * two round trips to `auth.admin` for one user, per agent, inside loops that
 * already cache by user id.
 *
 * Degrades to `{ displayName: null, locale: DEFAULT_LOCALE }` rather than
 * throwing: a name we cannot resolve must not fail an install.
 */
export async function ownerIdentity(
  userId: string | null | undefined,
): Promise<{ displayName: string | null; locale: Locale }> {
  if (!userId) return { displayName: null, locale: DEFAULT_LOCALE };
  try {
    const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
    const user = data?.user;
    if (!user) return { displayName: null, locale: DEFAULT_LOCALE };
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    return {
      displayName: agentSafeNameOf(user),
      locale: normalizeLocale(meta.locale),
    };
  } catch {
    return { displayName: null, locale: DEFAULT_LOCALE };
  }
}

/** The name rule above, for a user record already in hand. */
function agentSafeNameOf(user: { email?: string; user_metadata?: unknown }): string | null {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const named = [meta.username, meta.full_name, meta.name].find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  return named?.trim() ?? user.email?.split("@")[0] ?? null;
}

/**
 * Agent-safe names for the person ids stored on Project content (an email, or
 * a user id) — matched against `tenantId`'s current members only; see
 * `namesForActors`. Only user ids that are asked for are looked up, unless an
 * email is among the actors, which needs every member's address to match.
 */
export async function agentSafeNamesForActors(
  tenantId: string,
  actors: readonly string[],
): Promise<Map<string, string>> {
  if (actors.length === 0) return new Map();
  const admin = supabaseAdmin();
  const { data, error } = await admin.from("tenant_members").select("user_id").eq("tenant_id", tenantId);
  if (error) throw new Error(error.message);
  const wanted = new Set(actors);
  const anyEmail = actors.some((actor) => actor.includes("@"));
  const ids = (data ?? [])
    .map((row) => row.user_id as string)
    .filter((id) => anyEmail || wanted.has(id));
  const members: NamedMember[] = await Promise.all(
    ids.map(async (userId) => {
      try {
        const { data: found } = await admin.auth.admin.getUserById(userId);
        const user = found?.user;
        return { userId, email: user?.email ?? null, name: user ? agentSafeNameOf(user) : null };
      } catch {
        return { userId, email: null, name: null };
      }
    }),
  );
  return namesForActors(members, actors);
}

/** `agentSafeDisplayName` for many users at once, deduped. */
export async function agentSafeDisplayNames(
  userIds: readonly (string | null | undefined)[],
): Promise<Map<string, string | null>> {
  const ids = [...new Set(userIds.filter((v): v is string => typeof v === "string" && v.length > 0))];
  const names = new Map<string, string | null>();
  await Promise.all(
    ids.map(async (id) => {
      names.set(id, await agentSafeDisplayName(id));
    }),
  );
  return names;
}
