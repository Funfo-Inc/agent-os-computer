"use client";

import * as React from "react";
import toast from "react-hot-toast";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Cloning another member's agent into the caller's own agents, for the two
 * places that offer it: the agent's chat page and the Inbox's invitation.
 *
 * `source.id` is the agent's row id, which a copy's `clonedFromAgentId` points
 * at; `source.slug` is what the API and the chat URL are addressed by.
 */
export function useCloneToMyTeam(source: { id: string; slug: string } | null): {
  /** The caller's own copy, when they already took one. */
  myCopySlug: string | null;
  cloning: boolean;
  clone: () => Promise<void>;
} {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const { fleetAgents, refreshAgents } = useRuntimeAgents();
  const sourceId = source?.id ?? null;
  const sourceSlug = source?.slug ?? null;
  const myCopySlug = React.useMemo(
    () =>
      sourceId
        ? fleetAgents.find((a) => a.isOwner && a.clonedFromAgentId === sourceId)?.id ?? null
        : null,
    [fleetAgents, sourceId],
  );
  const [cloning, setCloning] = React.useState(false);
  const clone = React.useCallback(async () => {
    if (!sourceSlug || cloning) return;
    setCloning(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(sourceSlug)}/clone`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        agent?: { slug?: string };
      } | null;
      if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      await refreshAgents();
      toast.success(t("Cloned into your agents"));
      // Land on YOUR copy — auth cards there bind your own accounts.
      const cloneSlug = body?.agent?.slug;
      if (cloneSlug) {
        updateShellUrl(
          `${buildModuleUrl(workspaceSlug ?? "", "chat", "Direct messages")}?agent=${encodeURIComponent(cloneSlug)}`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCloning(false);
    }
  }, [apiFetch, cloning, refreshAgents, sourceSlug, t, workspaceSlug]);

  return { myCopySlug, cloning, clone };
}
