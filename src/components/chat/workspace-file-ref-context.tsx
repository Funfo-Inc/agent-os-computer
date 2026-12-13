"use client";

/**
 * Cross-component bridge for "click a workspace path → preview the file
 * + highlight it in the workspace tree".
 *
 * The chat message and the workspace tree live in different sub-trees
 * (`ChatConversationDetail` vs. `ChatLeftPanel`). They share a single
 * provider mounted in `ChatPage` so they can talk to each other:
 *
 *   - `useWorkspaceFileRef().previewFile(rawPath)` — opens the modal
 *     mounted by this provider AND broadcasts a highlight request so the
 *     workspace tree can scroll-to + flash the node.
 *
 *   - The workspace tree subscribes to `agent-os:workspace-highlight` window
 *     events to drive its own expansion + scroll behavior.
 *
 * Path resolution mirrors the runtime's `sanitizeWorkspaceSegment` so we
 * map agent-emitted shorthand like `outputs/foo.csv` (the agent renders
 * paths relative to its CWD which is the current thread workspace) onto
 * the real root-relative `users/<segment>/workspace/<threadId>/outputs/...`
 * that the preview API and tree expect.
 */
import * as React from "react";

import { updateShellUrl } from "@/components/shell/navigation";
import { WorkspaceFilePreviewModal } from "@/components/workspace-preview/modal";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { supabaseBrowser, withBrowserAuthUser } from "@/lib/supabase/browser";
import type { WorkspaceFileSelection } from "@/components/shell/types";
import { looksLikeWorkspacePath } from "@/components/chat/workspace-path-ref";

export const AGENT_OS_WORKSPACE_HIGHLIGHT_EVENT = "agent-os:workspace-highlight";

export type WorkspaceHighlightEventDetail = {
  /** Workspace root-relative path (already normalized via `resolvePath`). */
  path: string;
  agentSlug?: string;
};

export type WorkspaceFileRefResolution = WorkspaceFileSelection;

type Ctx = {
  agentSlug?: string;
  resolvePath: (raw: string) => WorkspaceFileRefResolution | null;
  previewFile: (raw: string) => void;
};

export const WorkspaceFileRefContext = React.createContext<Ctx | null>(null);

/** Parse a `projects/<projectId>/<okfPath>` citation into its parts, or null.
 * Exported for the chip renderer, which gives project refs their own look
 * (project icon + project-name subtitle) instead of the generic file card. */
export function parseProjectRef(cleaned: string): { projectId: string; okfPath: string } | null {
  if (!cleaned.startsWith("projects/")) return null;
  const parts = cleaned.split("/");
  if (parts.length < 3 || !parts[1]) return null;
  return { projectId: parts[1], okfPath: parts.slice(2).join("/") };
}

/** Mirrors runtime `sanitizeWorkspaceSegment` so we can derive the same
 *  on-disk directory name from an email/userId. */
function sanitizeWorkspaceSegment(value: string): string {
  const trimmed = value.trim();
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128) || "anonymous";
}

/**
 * Strip the kind of trailing punctuation Markdown sometimes leaves in
 * inline code spans (none typically — backtick spans preserve content
 * verbatim — but the path might also arrive via a non-code text path
 * later). Keeping this conservative.
 */
function cleanPathToken(raw: string): string {
  return raw
    .trim()
    .replace(/^[`'"]+/, "")
    .replace(/[`'"]+$/, "")
    .replace(/[.,;:!?)]+$/, "")
    .trim();
}

export function WorkspaceFileRefProvider({
  agentSlug,
  threadId,
  ownerEmail,
  children,
}: {
  agentSlug?: string;
  threadId?: string;
  /**
   * Email of the thread owner, when this thread was shared by another
   * member. The runtime keys a thread's workspace folder off the owner's
   * email — `users/<sanitize(ownerEmail)>/workspace/<threadId>/...` — for
   * the owner AND every viewer, so a viewer must resolve thread-relative
   * paths (`outputs/…`, `attachments/…`) against the owner's segment, not
   * their own. Undefined/equal-to-caller on owned threads, where it falls
   * back to the caller's own segment.
   */
  ownerEmail?: string;
  children: React.ReactNode;
}) {
  const [userSegment, setUserSegment] = React.useState<string | null>(null);
  const [openFile, setOpenFile] = React.useState<WorkspaceFileSelection | null>(null);
  const workspaceSlug = useWorkspaceSlug();
  const fetchCtx = useWorkspaceFetchContext();
  const viewerEmail = fetchCtx?.viewerEmail ?? null;
  const viewerUserId = fetchCtx?.viewerUserId ?? null;

  React.useEffect(() => {
    // Embed: the host handed us the member identity through the fetch context
    // (the shared browser session is absent — or the operator's — inside the
    // iframe). It's authoritative here, so use it and skip the browser probe;
    // otherwise thread-relative refs (`outputs/…`) can't resolve to a segment.
    if (viewerEmail || viewerUserId) {
      setUserSegment(
        viewerEmail ? sanitizeWorkspaceSegment(viewerEmail) : viewerUserId,
      );
      return;
    }
    const supabase = supabaseBrowser();
    let active = true;
    withBrowserAuthUser((user) => {
      if (!active) return;
      const email = user?.email ?? "";
      const userId = user?.id ?? "";
      const segment = email ? sanitizeWorkspaceSegment(email) : userId || null;
      setUserSegment(segment);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const email = session?.user?.email ?? "";
      const userId = session?.user?.id ?? "";
      const segment = email ? sanitizeWorkspaceSegment(email) : userId || null;
      setUserSegment(segment);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [viewerEmail, viewerUserId]);

  // The segment that owns this thread's workspace folder. On a shared
  // thread that's the OWNER's segment (the runtime writes every member's
  // turn there); on an owned thread `ownerEmail` is the caller's own email,
  // so this collapses to `userSegment`. Falling back to `userSegment` when
  // `ownerEmail` is absent mirrors the runtime, which keys the folder off
  // `ownerEmail ?? callerEmail`.
  const threadSegment = React.useMemo(
    () => (ownerEmail ? sanitizeWorkspaceSegment(ownerEmail) : userSegment),
    [ownerEmail, userSegment],
  );

  const resolvePath = React.useCallback(
    (raw: string): WorkspaceFileRefResolution | null => {
      const cleaned = cleanPathToken(raw);
      if (!looksLikeWorkspacePath(cleaned)) return null;

      const segments = cleaned.split("/");
      const name = segments[segments.length - 1] || cleaned;

      // Project citation: label with a readable breadcrumb of the OKF path.
      // The chip renderer resolves the project *name* itself (via the cached
      // projects list) and the click navigates to the Projects surface via
      // `previewFile`, not the preview modal.
      const project = parseProjectRef(cleaned);
      if (project) {
        const crumb = project.okfPath
          .split("/")
          .map((seg) => seg.replace(/\.md$/i, ""))
          .join(" ▸ ");
        // Pages read better without the storage extension (`q3-launch`, not
        // `q3-launch.md`) — the chip is a knowledge citation, not a file.
        return { name: name.replace(/\.md$/i, "") || name, path: cleaned, displayPath: crumb || cleaned };
      }

      // Already root-relative — use as-is. Covers `users/...`,
      // `reference/...`, `skills/...`, `agents/...`.
      if (
        cleaned.startsWith("users/") ||
        cleaned.startsWith("reference/") ||
        cleaned.startsWith("skills/") ||
        cleaned.startsWith("agents/")
      ) {
        return { name, path: cleaned, displayPath: cleaned };
      }

      // Thread-relative — we need the thread's owning segment + threadId to
      // construct the root-relative path. Without them, we can't open
      // the file in the modal, so we return null (the chip won't render).
      if (cleaned.startsWith("outputs/") || cleaned.startsWith("attachments/")) {
        if (!threadId || !threadSegment) return null;
        return {
          name,
          path: `users/${threadSegment}/workspace/${threadId}/${cleaned}`,
          displayPath: cleaned,
        };
      }

      return null;
    },
    [threadId, threadSegment],
  );

  const dispatchHighlight = React.useCallback(
    (path: string) => {
      if (typeof window === "undefined") return;
      window.dispatchEvent(
        new CustomEvent<WorkspaceHighlightEventDetail>(AGENT_OS_WORKSPACE_HIGHLIGHT_EVENT, {
          detail: { path, agentSlug },
        }),
      );
    },
    [agentSlug],
  );

  const previewFile = React.useCallback(
    (raw: string) => {
      // Project citations navigate to the Projects surface (the project UI *is*
      // the preview, §3.9) rather than opening the file preview modal.
      const project = parseProjectRef(cleanPathToken(raw));
      if (project) {
        const base = workspaceSlug
          ? `/${workspaceSlug}/projects/${project.projectId}`
          : `/projects/${project.projectId}`;
        const okf = project.okfPath
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/");
        updateShellUrl(`${base}/pages/${okf}`);
        return;
      }
      const resolved = resolvePath(raw);
      if (!resolved) return;
      setOpenFile(resolved);
      dispatchHighlight(resolved.path);
    },
    [dispatchHighlight, resolvePath, workspaceSlug],
  );

  const value = React.useMemo<Ctx>(
    () => ({ agentSlug, resolvePath, previewFile }),
    [agentSlug, resolvePath, previewFile],
  );

  return (
    <WorkspaceFileRefContext.Provider value={value}>
      {children}
      <WorkspaceFilePreviewModal
        open={Boolean(openFile)}
        onClose={() => setOpenFile(null)}
        agentSlug={agentSlug}
        file={openFile}
        threadId={threadId}
      />
    </WorkspaceFileRefContext.Provider>
  );
}

export function useWorkspaceFileRef(): Ctx | null {
  return React.useContext(WorkspaceFileRefContext);
}
