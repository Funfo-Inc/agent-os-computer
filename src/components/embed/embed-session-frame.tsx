"use client";

import * as React from "react";

import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { createEmbedSupabaseClient } from "@/lib/embed/embed-supabase-browser";

import { EmbedErrorBoundary } from "./embed-error-boundary";

/**
 * Shared client scaffolding for the direct-agent embed shell.
 * Loads the cookie-free Supabase session into the
 * in-memory browser client (which auto-refreshes), then provides the slug + a
 * per-request bearer header through WorkspaceFetchProvider so the reused app
 * components fetch as the embed member. Wraps children in the locale provider
 * and the embed error boundary.
 */
export function EmbedSessionFrame({
  workspaceSlug,
  locale,
  accessToken,
  refreshToken,
  memberUserId,
  memberEmail,
  children,
}: {
  workspaceSlug: string;
  locale: Locale;
  accessToken: string;
  refreshToken: string;
  memberUserId: string;
  memberEmail: string;
  children: React.ReactNode;
}) {
  // Always-current access token for the bearer header. We already hold a valid
  // freshly-minted token (the `accessToken` prop), so the bearer works
  // immediately — we do NOT block first render on setSession. The in-memory
  // client just loads the session so it can auto-refresh; onAuthStateChange
  // keeps this ref fresh thereafter.
  const tokenRef = React.useRef(accessToken);

  // Create the in-memory client and load the session INSIDE the effect (never
  // during render): in a cross-site iframe, supabase-js init can touch
  // partitioned browser storage and throw — which, if done in render, crashes
  // the shell above the error boundary and blanks the frame. The initial
  // `accessToken` is already valid, so render never depends on this; the client
  // exists only for best-effort token refresh. (See createEmbedSupabaseClient
  // for why it must be in-memory, not the shared app client.)
  React.useEffect(() => {
    let sb;
    try {
      sb = createEmbedSupabaseClient();
    } catch (err) {
      console.warn("[embed] supabase client init failed; refresh disabled", err);
      return;
    }
    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) tokenRef.current = session.access_token;
    });
    void sb.auth
      .setSession({ access_token: accessToken, refresh_token: refreshToken })
      .catch(() => undefined);
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [accessToken, refreshToken]);

  const fetchValue = React.useMemo(
    () => ({
      workspaceSlug,
      getAuthHeaders: () => ({ Authorization: `Bearer ${tokenRef.current}` }),
      // The reused chat components (workspace tree) can't read the member's
      // identity from the shared `supabaseBrowser()` inside the iframe, so hand
      // it to them explicitly here.
      viewerUserId: memberUserId,
      viewerEmail: memberEmail,
      embedViewer: true,
    }),
    [workspaceSlug, memberUserId, memberEmail],
  );

  return (
    <LocaleProvider initialLocale={locale}>
      <WorkspaceFetchProvider value={fetchValue}>
        <EmbedErrorBoundary>{children}</EmbedErrorBoundary>
      </WorkspaceFetchProvider>
    </LocaleProvider>
  );
}
