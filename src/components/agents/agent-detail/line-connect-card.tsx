"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import * as React from "react";

import { buildAgentDetailUrl, updateShellUrl } from "@/components/shell/navigation";
import { useKnownAgent } from "@/components/agents/use-agent-profile-connections";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { publicExposure } from "@/lib/channels/public-exposure";
import { useT } from "@/lib/i18n";
import type { LineChannelStatus } from "@/lib/channels/line-channel-status";
import { agentsKeys, settingsKeys } from "@/lib/query/keys";
import { LineConnectForm, type LineCredentials, type LineDmPolicy } from "./line-channel";

/**
 * Per-agent LINE connection card (Connections tab / composer chip / in-chat
 * card via `request_connection`) — the `line` lane. The agent runs a LINE
 * Official Account through its line_* tools, and those tools act through the
 * account's channel, so connecting here IS connecting the agent's LINE channel:
 * the agent computer checks the two pasted values with LINE, keeps them, sets
 * the channel's webhook to itself, and the agent answers on LINE from then on.
 * The Channels tab shows the same connection and keeps the settings that
 * change later (who can chat, groups, your own LINE link, disconnect).
 */

export type LineLaneStatusPayload = LineChannelStatus & {
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

/** Chrome-less body: a ConnectionsChecklist row, or inside the in-chat card. */
export function LineConnectCard({ agentSlug }: { agentSlug: string }) {
  const t = useT();
  // The card only has the agent's slug; the shell's list has its tools, which
  // say what opening the account to anyone would expose.
  const agent = useKnownAgent(agentSlug);
  const exposure = React.useMemo(
    () =>
      agent
        ? publicExposure({
            slug: agent.slug,
            toolNames: agent.tool_names,
            templateId: agent.template_id,
            mcpClientIds: agent.mcp_client_ids,
          })
        : null,
    [agent],
  );
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row, the composer chip and this card ride ONE fetch and one refresh.
  const { data, tenantId, error, refresh, setData } =
    useRuntimeResource<LineLaneStatusPayload | null>(
      settingsKeys.runtime(`connections:line:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/line?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as LineLaneStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);
  // Remount the form after a successful connect so the pasted values clear.
  const [formKey, setFormKey] = React.useState(0);

  const connected = data?.status === "active";
  const needsReconnect = data?.status === "error";
  const canManage = data?.canManage !== false;

  const onConnect = async (credentials: LineCredentials, dmPolicy: LineDmPolicy) => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/line`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, ...credentials, dmPolicy }),
      });
      const body = (await r.json().catch(() => ({}))) as LineLaneStatusPayload & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setData(body);
      setFormKey((key) => key + 1);
      // The Channels tab reads the same row through its own listing.
      await queryClient.invalidateQueries({
        queryKey: agentsKeys.channels(workspaceSlug || undefined, agentSlug),
      });
      await refresh();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const openChannels = () => {
    if (!workspaceSlug) return;
    updateShellUrl(`${buildAgentDetailUrl(workspaceSlug, agentSlug)}?tab=channels`);
  };

  const account = [data?.displayName, data?.basicId].filter(Boolean).join(" · ");

  const intro = !connected ? (
    <p className="text-xs leading-5 text-muted-foreground">
      {t(
        "Paste two values from the LINE Developers Console: the agent computer checks them with LINE, sets the webhook for you, and the agent starts answering on LINE.",
      )}
    </p>
  ) : null;
  const connectedInfo = connected ? (
    <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
      {account ? (
        <p className="text-muted-foreground">
          {t("Account")}: <span className="text-foreground/80">{account}</span>
        </p>
      ) : null}
      {data?.dmPolicy ? (
        <p className="text-muted-foreground">
          {t("Who can chat?")}{" "}
          <span className="text-foreground/80">
            {data.dmPolicy === "open" ? t("Anyone") : t("Linked members only")}
          </span>
        </p>
      ) : null}
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t(
          "Change who can chat, answer in LINE groups, link your own LINE, or disconnect on this agent's Channels tab.",
        )}
      </p>
    </div>
  ) : null;
  const reconnectNote =
    needsReconnect && data?.error ? (
      <p className="line-clamp-4 text-[11px] text-amber-700 dark:text-amber-400">{data.error}</p>
    ) : null;
  const form =
    canManage && !connected ? (
      <LineConnectForm
        key={formKey}
        busy={busy || !tenantId}
        framed={false}
        exposure={exposure}
        submitLabel={needsReconnect ? t("Reconnect LINE") : undefined}
        onSubmit={(credentials, dmPolicy) => void onConnect(credentials, dmPolicy)}
      />
    ) : null;
  const permissionNote = !canManage && !connected ? (
    <p className="text-[11px] text-muted-foreground">
      {data?.ownerOnly
        ? t("Only the agent's owner can connect this agent.")
        : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
    </p>
  ) : null;
  const errorText =
    error || opError ? (
      <p className="line-clamp-4 text-[11px] text-rose-700 dark:text-rose-300">{error ?? opError}</p>
    ) : null;
  const channelsAction =
    connected && workspaceSlug ? (
      <Button size="sm" variant="outline" className="gap-1.5" onClick={openChannels}>
        <Settings2 className="size-3.5" />
        {t("Channel settings")}
      </Button>
    ) : null;

  return (
    <div className="max-w-prose space-y-3">
      {intro}
      {connectedInfo}
      {reconnectNote}
      {form}
      {permissionNote}
      {errorText}
      {channelsAction}
    </div>
  );
}
