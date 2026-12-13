import type { AuthChangeEvent } from "@supabase/supabase-js";

import { isPresenceEligibleAccount } from "./config";

type Session = {
  user: { id: string; user_metadata: unknown; is_anonymous?: boolean };
} | null;

/**
 * Live auth scope for presence. The revision also separates a same-user
 * sign-out/sign-in batched into one React render, and lets a refreshed token
 * restart a publisher that stopped on a genuine 401.
 */
export function createPresenceSessionStore(initialUserId: string | null) {
  const initial = { userId: initialUserId, revision: 0 };
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    getServerSnapshot: () => initial,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onAuthStateChange: (event: AuthChangeEvent, session: Session) => {
      const userId = event !== "SIGNED_OUT" && session && isPresenceEligibleAccount(session.user)
        ? session.user.id
        : null;
      // Supabase can emit SIGNED_IN again on focus; that is not a new scope.
      if (userId === current.userId && event !== "TOKEN_REFRESHED") return;
      current = { userId, revision: current.revision + 1 };
      // Stop old requests synchronously, before React commits the new scope.
      for (const listener of listeners) listener();
    },
  };
}

export type PresenceSessionStore = ReturnType<typeof createPresenceSessionStore>;
