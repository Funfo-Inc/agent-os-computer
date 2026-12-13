"use client";

import * as React from "react";
import { ChevronDown, Info, Loader2, Plug, RefreshCw } from "lucide-react";

import { McpLogo } from "@/components/icons/mcp-logo";

import {
  ConnectionsChecklist,
  useAgentAuthChecklistItems,
  useConnectionLaneStatuses,
  type ConnectionsChecklistItem,
} from "@/components/agents/connections-checklist";
import { BrowserCredentialsCard } from "@/components/agents/agent-detail/browser-credentials-card";
import {
  disconnectMcpSignIn,
  startMcpSignIn,
  useMcpConnectionsQuery,
  useMcpOauthCallbackRefetch,
} from "@/components/agents/mcp-connections";
import { FreeeIntegrationCard } from "@/components/integrations/freee-integration-card";
import type { Agent } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { larkAuthDomainsForAgent, larkLaneComplete } from "@/lib/agents/lark-auth";
import { connectionLanesForAgent, isOauthPopupLane } from "@/lib/connections/lanes";
import {
  attachedMcpConnections,
  mcpConnectionState,
  type McpConnection,
} from "@/lib/connections/mcp-connection-state";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import {
  getSpecialistTemplate,
  specialistTemplateForAgentSlug,
} from "@/lib/specialists/templates";
import { cn } from "@/lib/utils";

/**
 * Agent detail → Connections. Surfaces and manages the external connections a
 * specialist agent owns, in one place:
 * - MCP servers attached to the agent (`mcp_client_ids`), with OAuth status and
 *   a Sign in / Reconnect action that runs the existing consent flow;
 * - any first-party REST connection the agent's specialist template declares
 *   (e.g. freee receipts), rendered by its self-contained card.
 *
 * Everything here is control-plane: OAuth is owned by the control plane, so the
 * tab loads and authorizes connections even while the runtime is asleep.
 */
export function AgentConnections({ agent }: { agent: Agent }) {
  const t = useT();

  const attachedIds = React.useMemo(
    () => new Set(agent.mcpClientIds ?? []),
    [agent.mcpClientIds],
  );
  // Suffix-aware: per-member instances carry slugs like `freee-<hash>`, which
  // an exact-slug lookup misses — that left the MCP card without its "what
  // this connection powers" summary, so it read as a redundant second freee
  // sign-in next to the per-agent receipts auth.
  const template = specialistTemplateForAgentSlug(agent.id);
  // freee only: the funfo-pos rest entries have their own tool-derived lane
  // (FunfoPosConnectCard below) — matching them here would render the legacy
  // freee receipts card for a POS agent.
  const restConnections = (template?.connections ?? []).filter(
    (c): c is { kind: "rest"; provider: "freee"; summary?: string } =>
      c.kind === "rest" && c.provider === "freee",
  );
  // Per-agent authorizations outside MCP: the agent's connection lanes
  // (OAuth popups, credential pastes, the Lark QR device flow — derived from
  // its tools via the connection-lane registry, one checklist row per lane).
  // Same cards as the agent hub, so connect/disconnect works from either
  // surface.
  const connectionLanes = connectionLanesForAgent({
    slug: agent.id,
    tool_names: agent.toolNames,
    template_id: agent.templateId,
  });
  const authItems = useAgentAuthChecklistItems({
    agentSlug: agent.id,
    lanes: connectionLanes,
    laneScopes: {
      lark: larkAuthDomainsForAgent(agent.id, agent.templateId),
    },
  });

  const {
    data: connectionsData,
    isFetching: loading,
    error: loadError,
    refetch,
  } = useMcpConnectionsQuery(agent.id);
  const connections = connectionsData ?? null;
  const error = loadError
    ? loadError instanceof Error
      ? loadError.message
      : String(loadError)
    : null;

  // The OAuth callback posts back to the opener when consent finishes.
  useMcpOauthCallbackRefetch(refetch);

  const attachedConnections = attachedMcpConnections(connections, agent.mcpClientIds);
  const hasAnything =
    attachedIds.size > 0 || restConnections.length > 0 || connectionLanes.length > 0;

  // Every auth lane renders as a row of ONE checklist card (see
  // ConnectionsChecklist): the per-member OAuth / funfo POS rows come from the
  // shared items hook, and the agent's MCP sign-ins append after them — both
  // hooks are shared with the chat-page agent hub, so the two surfaces always
  // show the same rows.
  const mcpItems = useAgentMcpChecklistItems({
    agentSlug: agent.id,
    mcpClientIds: agent.mcpClientIds,
    templateId: agent.templateId,
  });
  const checklistItems = [...authItems, ...mcpItems];

  return (
    <div className="@container/agent flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight">{t("Connections")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Authorize and manage the external services this specialist uses.")}
          </p>
        </div>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void refetch()} disabled={loading}>
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          {t("Refresh")}
        </Button>
      </div>

      {error ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
          {error}
        </div>
      ) : null}

      {checklistItems.length > 0 ? <ConnectionsChecklist items={checklistItems} /> : null}

      {attachedIds.size > 0 && loading && connections === null ? (
        <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
          <Loader2 className="mr-2 inline size-3.5 animate-spin" />
          {t("Loading…")}
        </div>
      ) : attachedIds.size > 0 && connections !== null && attachedConnections.length === 0 ? (
        <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
          {t("This agent's MCP connection isn't set up yet.")}
        </div>
      ) : null}

      {!hasAnything ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border bg-card px-6 py-10 text-center">
          <div className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Plug className="size-4" />
          </div>
          <p className="text-sm font-medium">{t("No connections")}</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {t("This agent doesn't manage any external connections. Attach an MCP server from the Tools tab to add one.")}
          </p>
        </div>
      ) : null}

      {/* Saved website sign-ins — its own section rather than a checklist row:
          the lane holds a LIST that is legitimately empty (an agent can browse
          for weeks without meeting a login wall), so a row would sit there
          reading "setup incomplete" for something that never blocks it. */}
      {connectionLanes.some((lane) => lane.id === "browser-credential") ? (
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("Website sign-ins")}
          </p>
          <BrowserCredentialsCard agentSlug={agent.id} />
        </section>
      ) : null}

      {/* Workspace-level freee REST card — LEGACY lane only: when the agent's
          tools already derive a per-agent OAuth lane (a checklist row above),
          showing this workspace card too would read as a second, redundant
          receipts sign-in. */}
      {restConnections.length > 0 && !connectionLanes.some(isOauthPopupLane) ? (
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("Receipts")}
          </p>
          <FreeeIntegrationCard />
        </section>
      ) : null}
    </div>
  );
}

/**
 * Checklist rows for the agent's attached MCP connections, on the same shared
 * query as the unauthorized-count badge. Used by the detail Connections tab
 * AND the chat-page agent hub, so both surfaces list the same authorizations
 * — an MCP sign-in is part of "connection setup", not a settings-only detail.
 * `canManage: false` renders the rows informational (no Sign-in button) for
 * viewers who can't manage the agent.
 */
export function useAgentMcpChecklistItems({
  agentSlug,
  mcpClientIds,
  templateId,
  canManage = true,
}: {
  agentSlug: string;
  mcpClientIds: readonly string[] | null | undefined;
  templateId?: string | null;
  canManage?: boolean;
}): ConnectionsChecklistItem[] {
  const t = useT();
  const attachedIds = React.useMemo(() => new Set(mcpClientIds ?? []), [mcpClientIds]);
  const { data } = useMcpConnectionsQuery(agentSlug, attachedIds.size > 0);
  if (attachedIds.size === 0) return [];
  // Stamped template first; slug inference is suffix-aware for per-member
  // instances (`freee-<hash>`).
  const template =
    (templateId ? getSpecialistTemplate(templateId) : null) ??
    specialistTemplateForAgentSlug(agentSlug);
  return attachedMcpConnections(data, mcpClientIds).map((conn) => {
    const tpl = template?.connections.find(
      (c) => c.kind === "mcp" && c.catalogId === conn.clientId,
    );
    return {
      key: `mcp:${conn.clientId}`,
      title: conn.name,
      subtitle: t("MCP server"),
      logo: <McpLogo className="size-4 text-violet-600 dark:text-violet-400" />,
      state: mcpConnectionState(conn.status),
      identity:
        conn.status === "active" && conn.toolCount != null
          ? t("{n} tools available", { n: conn.toolCount })
          : null,
      body: (
        <McpChecklistBody
          conn={conn}
          agentSlug={agentSlug}
          description={tpl?.summary}
          // The route stamps whether the VIEWER may sign this agent in;
          // the caller's flag can only narrow that further.
          canManage={canManage && conn.canManage !== false}
        />
      ),
    } satisfies ConnectionsChecklistItem;
  });
}

/**
 * Chrome-less ConnectionsChecklist row body for one MCP connection: the
 * template's "what this powers" summary, a Sign in / Reconnect action that
 * runs the existing consent flow, and the tools list once connected. Owns its
 * own busy/error state so the row works identically on every surface; the
 * post-connect refresh goes through the shared MCP query.
 */
function McpChecklistBody({
  conn,
  agentSlug,
  description,
  canManage,
}: {
  conn: McpConnection;
  agentSlug: string;
  description?: string;
  canManage: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  // Handle for refetching the shared cache only — the subscription that
  // renders this row already fetches it.
  const { refetch } = useMcpConnectionsQuery(agentSlug, false);
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = React.useState(false);

  const connected = conn.status === "active";
  const tools = conn.tools ?? [];
  const canExpand = connected && tools.length > 0;

  // Sign out the agent's own grant — tokens stripped, client registration
  // kept, row back to "Sign in". Parity with the other lanes' Disconnect.
  const disconnect = React.useCallback(async () => {
    setBusy(true);
    setOpError(null);
    try {
      await disconnectMcpSignIn(apiFetch, conn, agentSlug);
      await refetch();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [agentSlug, apiFetch, conn, refetch]);

  const signIn = React.useCallback(async () => {
    setBusy(true);
    setOpError(null);
    try {
      await startMcpSignIn(apiFetch, conn, agentSlug);
      await refetch();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [agentSlug, apiFetch, conn, refetch]);

  const action =
    !connected && canManage ? (
      <Button size="sm" className="gap-1.5" onClick={() => void signIn()} disabled={busy}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
        {conn.status === "error" ? t("Reconnect") : t("Sign in")}
      </Button>
    ) : connected && (canExpand || canManage) ? (
      <>
        {canExpand ? (
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => setToolsOpen((o) => !o)}
            aria-expanded={toolsOpen}
          >
            {toolsOpen ? t("Hide tools") : t("View tools")}
            <ChevronDown
              className={cn("size-3.5 transition-transform", toolsOpen && "rotate-180")}
            />
          </Button>
        ) : null}
        {/* Same affordance as the other lanes: 切断, not re-consent. A dead
            grant that still reads "active" is two clicks now (Disconnect →
            Sign in) — the disconnected row's Sign in IS the reconnect. */}
        {canManage ? (
          <Button
            size="sm"
            variant="ghost"
            className="gap-1.5 text-muted-foreground"
            onClick={() => void disconnect()}
            disabled={busy}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t("Disconnect")}
          </Button>
        ) : null}
      </>
    ) : null;

  return (
    <div className="max-w-prose space-y-3">
      {description ? (
        <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{t(description)}</p>
      ) : null}
      {/* The provider's own setup prerequisite, shown only while the sign-in
          is still outstanding — once connected it's settled history, and a
          standing caveat under a green row reads as an unresolved problem.
          This is the step nobody can do from here: Money Forward, for one,
          refuses consent on its own screens until the tenant's admin has
          enabled the App Portal, and that failure never reaches us. */}
      {!connected && conn.note ? (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/30 px-3 py-2">
          <Info className="mt-px size-3.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-foreground/80">
              {t("Before you sign in")}
            </p>
            <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{t(conn.note)}</p>
          </div>
        </div>
      ) : null}
      {conn.status === "error" && conn.error ? (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">{conn.error}</p>
      ) : null}
      {opError ? (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">{opError}</p>
      ) : null}
      {action ? <div className="flex items-center gap-2">{action}</div> : null}
      {canExpand && toolsOpen ? (
        <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border bg-muted/20 p-3">
          {tools.map((tool) => (
            <div key={tool.name} className="min-w-0">
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground/80">
                {tool.name}
              </code>
              {tool.description ? (
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                  {tool.description}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Count of the agent's connections that still need authorizing: attached MCP
 * connections with status !== "active", plus the per-agent member-OAuth
 * (GBP/freee) and Lark authorizations when the agent's tools call for them.
 * Drives the warning indicator on the agent detail page and the Connections
 * card on the capability canvas. Best-effort — a failed fetch just yields 0
 * rather than surfacing an error.
 *
 * Every input rides a shared React Query cache (the MCP list via
 * `useMcpConnectionsQuery`, the lanes via `useConnectionLaneStatuses`), so
 * the badge always agrees with the Connections tab: any refresh there — the
 * Refresh button, an OAuth popup's postMessage, the window-focus refetch —
 * updates this count too.
 */
export function useUnauthorizedConnectionCount(agent: Agent): number {
  const attachedIds = React.useMemo(
    () => new Set(agent.mcpClientIds ?? []),
    [agent.mcpClientIds],
  );
  const { data: mcpConnections, refetch } = useMcpConnectionsQuery(
    agent.id,
    attachedIds.size > 0,
  );
  const count = attachedMcpConnections(mcpConnections, agent.mcpClientIds).filter(
    (c) => mcpConnectionState(c.status) !== "done",
  ).length;
  useMcpOauthCallbackRefetch(refetch, attachedIds.size > 0);

  // Per-agent authorization lanes beyond MCP. While a status is still
  // loading (null) it counts as authorized — no flash of amber.
  const lanes = connectionLanesForAgent({
    slug: agent.id,
    tool_names: agent.toolNames,
    template_id: agent.templateId,
  });
  const laneIds = React.useMemo(
    () => new Set(lanes.map((lane) => lane.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content
    [lanes.map((lane) => lane.id).join(",")],
  );
  const laneStatuses = useConnectionLaneStatuses(agent.id, laneIds);

  const larkDomains = larkAuthDomainsForAgent(agent.id, agent.templateId);
  const unauthorizedLanes = lanes.filter((lane) => {
    if (!lane.checklistRow) return false;
    const status = laneStatuses[lane.id];
    if (!status) return false;
    if (lane.id === "lark") {
      // Mirror the checklist's own done state (larkLaneComplete) exactly —
      // an app-bound agent with no template domains is COMPLETE (the user
      // grant is asked for in chat), so it must not wear the amber badge
      // while its card says "setup complete".
      return !larkLaneComplete(status.stage, larkDomains, status.userScopes);
    }
    return status.status !== "active";
  }).length;
  return count + unauthorizedLanes;
}

/**
 * Whether to show the Connections tab for an agent: it has MCP servers attached
 * or its specialist template declares a REST connection.
 */
export function agentHasConnections(agent: Agent): boolean {
  if ((agent.mcpClientIds ?? []).length > 0) return true;
  if (
    connectionLanesForAgent({
      slug: agent.id,
      tool_names: agent.toolNames,
      template_id: agent.templateId,
    }).length > 0
  ) {
    return true;
  }
  const template = specialistTemplateForAgentSlug(agent.id);
  return (template?.connections ?? []).some((c) => c.kind === "rest");
}
