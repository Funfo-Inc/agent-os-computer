"use client";

import * as React from "react";
import type { User } from "@supabase/supabase-js";

import { senderAvatarUrl, senderDisplayName } from "@/lib/chat/sender-attribution";
import { supabaseBrowser, withBrowserAuthUser } from "@/lib/supabase/browser";

export type ViewerProfile = {
  userId: string;
  name: string | null;
  avatarUrl: string | null;
};

/**
 * The signed-in user's display name and picture, resolved the same way the
 * messages route labels a shared thread's senders — so the message a member
 * has just sent wears the same name and avatar it will carry once the server
 * re-hydrates the transcript.
 *
 * Seeded from the browser session, then kept current through auth changes
 * and the `agent-os:profile-updated` event Settings fires after a profile edit.
 * Null until the session has been read, or when there is none (the embed
 * iframe, for one) — callers fall back to the unnamed "Shared member" label.
 */
export function useViewerProfile(enabled = true): ViewerProfile | null {
  const [profile, setProfile] = React.useState<ViewerProfile | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    let active = true;
    const apply = (user: User | null) => {
      if (!active) return;
      setProfile(
        user
          ? { userId: user.id, name: senderDisplayName(user), avatarUrl: senderAvatarUrl(user) }
          : null,
      );
    };
    withBrowserAuthUser(apply);
    const onProfileUpdated = () => withBrowserAuthUser(apply);
    window.addEventListener("agent-os:profile-updated", onProfileUpdated);
    const { data: sub } = supabaseBrowser().auth.onAuthStateChange((_event, session) => {
      apply(session?.user ?? null);
    });
    return () => {
      active = false;
      window.removeEventListener("agent-os:profile-updated", onProfileUpdated);
      sub.subscription.unsubscribe();
    };
  }, [enabled]);

  return profile;
}
