import { isPresenceEligibleAccount } from "./config";

type PresenceUser = {
  id: string;
  email?: string | null;
  user_metadata: unknown;
  is_anonymous?: boolean;
};

type UserLookup = () => Promise<{
  data: { user: PresenceUser | null };
  error: { status?: number } | null;
}>;

/** Keep auth service failures retryable; only a rejected session is a 401. */
export async function resolvePresenceUser(lookup: UserLookup): Promise<
  | { ok: true; user: PresenceUser & { email: string | null } }
  | { ok: false; status: 401 | 403 | 503; error: string }
> {
  const unavailable = { ok: false, status: 503, error: "presence is temporarily unavailable" } as const;
  try {
    const { data, error } = await lookup();
    if (error) {
      const status = error.status ?? 0;
      if (status < 400 || status >= 500 || status === 408 || status === 429) {
        return unavailable;
      }
      return { ok: false, status: 401, error: "unauthenticated" };
    }
    if (!data.user) return { ok: false, status: 401, error: "unauthenticated" };
    if (!isPresenceEligibleAccount(data.user)) {
      return { ok: false, status: 403, error: "presence is not available for this account" };
    }
    return { ok: true, user: { ...data.user, email: data.user.email ?? null } };
  } catch {
    return unavailable;
  }
}
