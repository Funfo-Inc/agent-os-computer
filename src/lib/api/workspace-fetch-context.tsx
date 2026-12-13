"use client";

import * as React from "react";

/**
 * Optional override for the workspace fetch layer.
 *
 * The normal app derives the workspace slug from the route (`useParams`) and
 * authenticates via the Supabase session cookie, so it never mounts this
 * provider — the hooks fall back to that behaviour when the context is absent.
 *
 * The agent-embed shell (`/embed/team/...`) is different: it is a third-party
 * iframe with no route slug in the URL and **no cookie** (cross-site cookies are
 * dropped). It holds the workspace slug and an in-memory Supabase access token,
 * and feeds both to the reused components through this context so every
 * `useWorkspaceApi()` call targets the right workspace and carries
 * `Authorization: Bearer <jwt>`.
 */
export type WorkspaceFetchContextValue = {
  /** Workspace slug to use instead of the route param. */
  workspaceSlug: string;
  /**
   * Extra headers attached to every workspace API call — used to inject
   * `Authorization: Bearer <jwt>`. Called per request so a refreshed token is
   * always current; return `undefined` for no extra headers.
   */
  getAuthHeaders?: () => Record<string, string> | undefined;
  /**
   * The viewer's own identity, when the host (the embed) knows it up front and
   * the shared Supabase browser session is absent (cross-site iframe) or belongs
   * to a different person (a logged-in operator on the same origin). Reused
   * components (the workspace tree) prefer these over `supabaseBrowser().auth` so
   * they scope to the embed MEMBER, not whoever the shared client returns.
   */
  viewerUserId?: string | null;
  viewerEmail?: string | null;
  /**
   * True inside the team embed. Embed-provisioned members are external
   * visitors: workspace-config reads (e.g. runtime secret status) 403 for
   * them by design, so hooks use this to skip those fetches entirely instead
   * of logging a guaranteed failure.
   */
  embedViewer?: boolean;
};

const WorkspaceFetchContext =
  React.createContext<WorkspaceFetchContextValue | null>(null);

export function WorkspaceFetchProvider({
  value,
  children,
}: {
  value: WorkspaceFetchContextValue;
  children: React.ReactNode;
}) {
  return (
    <WorkspaceFetchContext.Provider value={value}>
      {children}
    </WorkspaceFetchContext.Provider>
  );
}

export function useWorkspaceFetchContext(): WorkspaceFetchContextValue | null {
  return React.useContext(WorkspaceFetchContext);
}
