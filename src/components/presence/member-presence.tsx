"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { createPresencePublisher, heartbeatOutcomeFromResponse } from "@/lib/presence/publisher";
import { createPresenceSessionStore, type PresenceSessionStore } from "@/lib/presence/session";
import { retryAfterMs } from "@/lib/presence/timing";
import { memberPresenceKeys } from "@/lib/query/keys";
import { supabaseBrowser } from "@/lib/supabase/browser";

/**
 * Who presence is published and read for: the agent computer in the page URL
 * and the signed-in member. `null` when the feature is off for this agent
 * computer or the account isn't eligible (embed / anonymous) — then nothing
 * publishes, nothing polls, and the chart renders plain avatars.
 */
export type MemberPresenceScope = {
  workspaceSlug: string;
  tenantId: string;
  userId: string;
  authRevision: number;
};

const MemberPresenceContext = React.createContext<MemberPresenceScope | null>(null);

export function useMemberPresenceScope(): MemberPresenceScope | null {
  return React.useContext(MemberPresenceContext);
}

/**
 * Mounted once around the authenticated application shell — above every
 * module and outside the runtime sleep gate — so any visible app page (HQ,
 * Projects, DMs, Files, Settings) keeps its member online, and an asleep agent
 * computer is never involved.
 */
export function MemberPresenceProvider({
  enabled,
  tenantId,
  userId,
  children,
}: {
  enabled: boolean;
  tenantId: string;
  userId: string | null;
  children: React.ReactNode;
}) {
  const workspaceSlug = useWorkspaceSlug();
  const [sessionStore] = React.useState(() => createPresenceSessionStore(userId));
  const session = React.useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  React.useEffect(() => {
    if (!enabled) return;
    // Includes INITIAL_SESSION and auth changes broadcast by other tabs. Do
    // not call an async auth method inside the callback (Supabase holds a lock).
    const { data: { subscription } } = supabaseBrowser().auth.onAuthStateChange(
      sessionStore.onAuthStateChange,
    );
    return () => subscription.unsubscribe();
  }, [enabled, sessionStore]);

  const scope = React.useMemo<MemberPresenceScope | null>(
    () =>
      enabled && workspaceSlug && tenantId && session.userId
        ? { workspaceSlug, tenantId, userId: session.userId, authRevision: session.revision }
        : null,
    [enabled, workspaceSlug, tenantId, session],
  );
  return (
    <MemberPresenceContext.Provider value={scope}>
      {scope ? <MemberPresencePublisher scope={scope} sessionStore={sessionStore} /> : null}
      {children}
    </MemberPresenceContext.Provider>
  );
}

/**
 * The heartbeat loop's DOM wiring. One loop per scope: switching agent
 * computer or account disposes the old one (cancelling its in-flight request
 * and dropping its cached snapshot) before the new one's first beat.
 */
function MemberPresencePublisher({ scope, sessionStore }: {
  scope: MemberPresenceScope;
  sessionStore: PresenceSessionStore;
}) {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const { workspaceSlug, tenantId, userId, authRevision } = scope;

  React.useEffect(() => {
    // Auth can change between render and this effect.
    if (sessionStore.getSnapshot().revision !== authRevision) return;
    const snapshotKey = memberPresenceKeys.snapshot(workspaceSlug, tenantId, userId, authRevision);
    let acceptedOnce = false;

    const publisher = createPresencePublisher({
      isVisible: () => document.visibilityState === "visible",
      send: async (signal) => {
        const res = await apiFetch("/api/member-presence", {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
          signal,
        });
        return heartbeatOutcomeFromResponse(res, retryAfterMs);
      },
      onAccepted: () => {
        // Entry fires the heartbeat and the chart's first read together, so the
        // read can land first and show the caller offline for a whole poll.
        // Re-read once the first beat is in — authoritative state, not an
        // optimistic dot.
        if (acceptedOnce) return;
        acceptedOnce = true;
        void queryClient.invalidateQueries({ queryKey: snapshotKey, exact: true });
      },
    });
    const disposeScope = () => {
      publisher.dispose();
      // removeQueries also aborts an in-flight read, so its late result cannot
      // repopulate the old account's cache.
      queryClient.removeQueries({ queryKey: snapshotKey, exact: true });
    };
    const unsubscribe = sessionStore.subscribe(disposeScope);

    const onVisibility = () => {
      if (document.visibilityState === "visible") publisher.wake();
      else publisher.pause();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) publisher.wake();
    };
    // `online` = connectivity back; `resume` = Chrome's Page Lifecycle thaw.
    // Being merely unfocused is NOT a trigger either way: a visible window
    // behind another app is still a visible page.
    window.addEventListener("online", publisher.wake);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("resume", publisher.wake);
    document.addEventListener("freeze", publisher.pause);

    return () => {
      unsubscribe();
      disposeScope();
      window.removeEventListener("online", publisher.wake);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("resume", publisher.wake);
      document.removeEventListener("freeze", publisher.pause);
    };
  }, [apiFetch, queryClient, workspaceSlug, tenantId, userId, authRevision, sessionStore]);

  return null;
}
