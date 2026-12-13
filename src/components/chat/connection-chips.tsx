"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import {
  connectionLaneStatusKey,
  laneIdentity,
  laneStateFor,
  useConnectionLaneStatuses,
  useConnectionTenantId,
} from "@/components/agents/connections-checklist";
import {
  disconnectMcpSignIn,
  startMcpSignIn,
  useMcpConnectionsQuery,
  useMcpOauthCallbackRefetch,
} from "@/components/agents/mcp-connections";
import { ConnectionStatusDot } from "./connection-status-dot";
import { SpecialistSetupChip } from "./specialist-setup-chip";
import { McpLogo } from "@/components/icons/mcp-logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { larkAuthDomainsForAgent } from "@/lib/agents/lark-auth";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { stampChatGrantAck } from "@/lib/connections/chat-grant-ack";
import {
  laneChipCanDisconnect,
  needsLayout,
  splitChipEntries,
  stackMarks,
  type ChipEntryState,
} from "@/lib/connections/connection-chip-groups";
import { buildConnectionRequestPrompt } from "@/lib/connections/connection-request-prompt";
import { connectionLanesForAgent, type ConnectionLane } from "@/lib/connections/lanes";
import { attachedMcpConnections, mcpConnectionState } from "@/lib/connections/mcp-connection-state";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  getSpecialistTemplate,
  specialistTemplateForAgentSlug,
} from "@/lib/specialists/templates";

/**
 * Connection status in its own row above the composer's toolbar — the "is this
 * agent ready to work" signal on BOTH chat surfaces (the new-chat hub and the
 * thread view). Two kinds of connection feed it:
 *
 * - Every checklist LANE the agent's tools imply (Google Workspace, Lark, …).
 *   Connecting one never happens from the chip: its action hands the host a
 *   canned "please help me connect …" user turn (sent as a new chat or into
 *   the current thread), and the agent answers with its in-chat connect card
 *   (`request_connection`). Chat is the one front door.
 * - Every MCP server attached through `mcp_client_ids` (the Zapier and Money
 *   Forward specialists' connections). Their action starts the provider's
 *   sign-in DIRECTLY — the consent flow the detail page's Connections tab runs
 *   — because MCP has no in-chat card: `request_connection` only knows lanes,
 *   and the grant is the control plane's to mint, not the agent's to ask for.
 *
 * Grouping (`connection-chip-groups.ts`): everything connected folds into ONE
 * quiet control of stacked logos whose list (hover, or tap on phones) names each
 * product and account. A green dot marks connected accounts; an orange dot
 * marks connections that need attention, alongside their service mark and
 * Connect action. Error text stays amber.
 *
 * Disconnecting: each connected row the viewer manages has a Disconnect
 * button, behind a confirmation that names the account, says when the agent
 * is shared (everyone loses the connection) and when the lane deletes what it
 * brought in (`disconnectDeletesData`). It is the same DELETE as the lane's
 * card on the Connections tab. LINE and Lark keep theirs on the card
 * (`laneChipCanDisconnect`).
 */
export function AgentConnectionChips({
  agent,
  agentSlug,
  onAskAgent,
  onSetupBusyChange,
  disabled,
}: {
  /** The agent row (or the connection-relevant subset of it); null while loading. */
  agent:
    | {
        tool_names?: readonly string[] | null;
        template_id?: string | null;
        slug?: string | null;
        mcp_client_ids?: readonly string[] | null;
      }
    | null
    | undefined;
  agentSlug: string | null;
  /** Deliver the canned connect ask to the agent (new thread or current one). */
  onAskAgent: (lane: ConnectionLane, prompt: string) => void;
  onSetupBusyChange?: (busy: boolean) => void;
  /** A send is already in flight — asking now would collide with it. */
  disabled?: boolean;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const lanes = React.useMemo(
    () => connectionLanesForAgent(agent).filter((lane) => lane.checklistRow),
    [agent],
  );
  const activeIds = React.useMemo(() => new Set(lanes.map((lane) => lane.id)), [lanes]);
  const statuses = useConnectionLaneStatuses(agentSlug, activeIds);
  const larkDomains = React.useMemo(
    () => (agentSlug ? larkAuthDomainsForAgent(agentSlug, agent?.template_id) : []),
    [agent?.template_id, agentSlug],
  );
  const mcpClientIds = agent?.mcp_client_ids ?? null;
  const hasMcp = Boolean(agentSlug) && (mcpClientIds?.length ?? 0) > 0;
  // The same shared query (and OAuth-callback refetch) as the detail page's
  // checklist, so a sign-in finished on either surface flips both.
  const mcpQuery = useMcpConnectionsQuery(agentSlug ?? "", hasMcp);
  useMcpOauthCallbackRefetch(mcpQuery.refetch, hasMcp);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const queryClient = useQueryClient();
  const tenantId = useConnectionTenantId();
  // The connected entry whose Disconnect is being confirmed.
  const [confirming, setConfirming] = React.useState<ChipEntry | null>(null);

  if (!agentSlug) return null;

  // Stamped template first; slug inference is suffix-aware for per-member
  // instances (`zapier-<hash>`) — the same resolution as the detail page, for
  // the template's "what this connection powers" summary.
  const installedTemplate = agent?.template_id ? getSpecialistTemplate(agent.template_id) : null;
  const template = installedTemplate ?? specialistTemplateForAgentSlug(agentSlug);
  const setup = installedTemplate?.setup;
  const entries: ChipEntry[] = [];
  for (const lane of lanes) {
    const status = statuses[lane.id] ?? null;
    const state = laneStateFor(lane, status, lane.id === "lark" ? larkDomains : []);
    // Stay quiet until the status is known — no amber flash at someone whose
    // agent is already connected (same rule as the needs-auth badge).
    if (state === "unknown") continue;
    const identity = laneIdentity(lane, status, t);
    entries.push({
      key: `lane:${lane.id}`,
      name: t(lane.brand),
      mark: lane.logo ? { kind: "logo", src: lane.logo } : { kind: "text" },
      state,
      identity,
      account: identity,
      details: lane.subtitle ? [{ text: t(lane.subtitle) }] : [],
      hint: t("Ask the agent to connect it here in chat."),
      canManage: status?.canManage !== false,
      ownerOnly: status?.ownerOnly === true,
      shared: status?.shared === true,
      deletesData: lane.disconnectDeletesData === true,
      disconnect:
        tenantId && laneChipCanDisconnect(lane.id, status)
          ? async () => {
              const r = await apiFetch(
                `/api/admin/tenants/${tenantId}/connections/${lane.id}?agent=${encodeURIComponent(agentSlug)}`,
                { method: "DELETE" },
              );
              if (!r.ok) {
                const body = (await r.json().catch(() => ({}))) as { error?: string };
                throw new Error(body.error ?? `HTTP ${r.status}`);
              }
              // Every surface showing this lane (the chip, the Connections
              // tab, an in-chat card) reads this one key.
              await queryClient.invalidateQueries({
                queryKey: connectionLaneStatusKey(lane.id, agentSlug),
              });
            }
          : undefined,
      connect: () => {
        // Handing the request to the agent IS the lark chat-grant step's
        // completing act — same optimistic ack the checklist's own "Ask the
        // agent" button stamps; real grant state supersedes.
        if (lane.id === "lark" && workspaceSlug) {
          stampChatGrantAck(workspaceSlug, "lark", agentSlug);
        }
        onAskAgent(lane, buildConnectionRequestPrompt(t, lane));
      },
    });
  }
  // Not loaded yet ⇒ no MCP entries (same quiet rule as the lanes).
  if (hasMcp && mcpQuery.data) {
    for (const conn of attachedMcpConnections(mcpQuery.data, mcpClientIds)) {
      const key = `mcp:${conn.clientId} ${conn.serverKey ?? ""}`;
      const state = mcpConnectionState(conn.status);
      const summary =
        template?.connections.find((c) => c.kind === "mcp" && c.catalogId === conn.clientId)
          ?.summary ?? null;
      const details: ChipDetail[] = [];
      if (summary) details.push({ text: t(summary) });
      if (state === "error" && conn.error) details.push({ text: conn.error, warn: true });
      // The provider's own setup prerequisite (Money Forward's App Portal, for
      // one) — the step nobody can do from here, so it goes in front of the
      // click that would otherwise fail on the provider's screens.
      if (conn.note) details.push({ text: t(conn.note) });
      entries.push({
        key,
        name: conn.name,
        mark: { kind: "mcp" },
        state,
        identity:
          conn.toolCount != null ? t("{n} tools available", { n: conn.toolCount }) : null,
        // A tool count is not an account: the confirmation names the service.
        account: null,
        details,
        hint: t("Sign in to connect it (opens a new tab)."),
        canManage: conn.canManage !== false,
        ownerOnly: conn.ownerOnly === true,
        shared: false,
        deletesData: false,
        disconnect:
          conn.canManage !== false
            ? async () => {
                await disconnectMcpSignIn(apiFetch, conn, agentSlug);
                await mcpQuery.refetch();
              }
            : undefined,
        connect: async () => {
          setBusyKey(key);
          try {
            await startMcpSignIn(apiFetch, conn, agentSlug);
            await mcpQuery.refetch();
          } catch (err) {
            toast.error(
              t("Couldn't start the sign-in: {error}", {
                error: err instanceof Error ? err.message : String(err),
              }),
            );
          } finally {
            setBusyKey(null);
          }
        },
      });
    }
  }

  const { connected, needing } = splitChipEntries(entries);
  const layout = needsLayout(needing);
  if (!setup && connected.length === 0 && needing.length === 0) return null;
  return (
    <>
      {setup && (
        <SpecialistSetupChip agentSlug={agentSlug} setup={setup} disabled={disabled} onBusyChange={onSetupBusyChange} />
      )}
      {layout === "blocked" ? (
        <CannotManageChip ownerOnly={needing.some((entry) => entry.ownerOnly)} />
      ) : null}
      {layout === "chip" ? (
        <NeedsChip entry={needing[0]!} busy={busyKey === needing[0]!.key} disabled={disabled} />
      ) : null}
      {layout === "group" ? (
        <NeedsGroupChip entries={needing} busyKey={busyKey} disabled={disabled} />
      ) : null}
      {connected.length > 0 ? (
        <ConnectedGroupChip entries={connected} onDisconnect={setConfirming} />
      ) : null}
      <DisconnectConfirmDialog entry={confirming} onClose={() => setConfirming(null)} />
    </>
  );
}

type ChipDetail = { text: string; warn?: boolean };

/** One connection, lane or MCP, in the shape every chip renders. */
type ChipEntry = {
  key: string;
  /** Localized product name ("Google Workspace", "Google ビジネスプロフィール"). */
  name: string;
  mark: ConnectionMarkKind;
  state: ChipEntryState;
  /** Connected account (email, org, tool count), when the lane reports one. */
  identity: string | null;
  /** What the connection unlocks, plus any error or provider prerequisite. */
  details: ChipDetail[];
  /** What pressing Connect does (asks the agent in chat / opens a new tab). */
  hint: string;
  /** Can the VIEWER connect it? */
  canManage: boolean;
  ownerOnly: boolean;
  connect: () => void | Promise<void>;
  /** The connected account the Disconnect confirmation names; null names the service. */
  account: string | null;
  /** A public agent: its connection acts for everyone who uses it. */
  shared: boolean;
  /** Disconnecting also deletes what the connection brought in. */
  deletesData: boolean;
  /** Present when the VIEWER may disconnect it from the chip; throws with the reason. */
  disconnect?: () => Promise<void>;
};

export type ConnectionMarkKind = { kind: "logo"; src: string } | { kind: "mcp" } | { kind: "text" };

/**
 * A connection's mark, sized by the caller; text initials when we ship no
 * logo. Also drawn by the agent's profile card (agent-profile-card.tsx).
 */
export function ConnectionMark({
  mark,
  name,
  className,
}: {
  mark: ConnectionMarkKind;
  name: string;
  className?: string;
}) {
  const base = `flex shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-background ${className ?? "size-4"}`;
  if (mark.kind === "logo") {
    // White in dark too, so a dark brand mark (GitHub, X) stays visible.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={mark.src} alt="" className={`${base} object-contain dark:bg-white`} />;
  }
  if (mark.kind === "mcp") {
    return (
      <span className={base} aria-hidden="true">
        <McpLogo className="size-[85%] text-violet-600 dark:text-violet-400" />
      </span>
    );
  }
  return (
    <span className={`${base} bg-muted text-[8px] font-semibold text-foreground/70`} aria-hidden="true">
      {name.slice(0, 2)}
    </span>
  );
}

function EntryMark({ entry, className }: { entry: ChipEntry; className?: string }) {
  return <ConnectionMark mark={entry.mark} name={entry.name} className={className} />;
}

/**
 * The logos side by side, "+N" past the cap. Not overlapped: at this size an
 * overlap crops the right edge that makes a Google "G" (or GitHub's mark)
 * recognizable.
 */
function MarkStack({ entries }: { entries: readonly ChipEntry[] }) {
  const { shown, extra } = stackMarks(entries);
  return (
    <span className="flex items-center gap-0.5" aria-hidden="true">
      {shown.map((entry) => (
        <EntryMark key={entry.key} entry={entry} className="size-4" />
      ))}
      {extra > 0 ? <span className="pl-0.5 text-[10px] tabular-nums">+{extra}</span> : null}
    </span>
  );
}

/** One row of a group's list: mark, name, then the row's own lines. */
function EntryRow({
  entry,
  children,
  action,
}: {
  entry: ChipEntry;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-2.5 rounded-md px-2 py-1.5">
      <EntryMark entry={entry} className="mt-0.5 size-5" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium text-foreground">{entry.name}</div>
        {children}
      </div>
      {action}
    </li>
  );
}

/**
 * Every connected connection as ONE quiet control: status dot + stacked logos.
 * The list opens on hover (desktop) or tap (phones, which never hover) and
 * names each product and account — the only place two Google logos differ.
 * A row the viewer manages ends in Disconnect, which closes the list and
 * hands the entry to the confirmation dialog.
 */
function ConnectedGroupChip({
  entries,
  onDisconnect,
}: {
  entries: readonly ChipEntry[];
  onDisconnect: (entry: ChipEntry) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={200}
        render={
          <button
            type="button"
            aria-label={t("{n} connected", { n: entries.length })}
            className="flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [@media(pointer:coarse)]:h-11"
          />
        }
      >
        <ConnectionStatusDot connected />
        <MarkStack entries={entries} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-1.5rem)] max-h-(--available-height) overflow-y-auto p-1.5">
        <div className="px-2 pb-0.5 pt-1 text-[11px] font-medium text-muted-foreground">
          {t("Connected accounts")}
        </div>
        <ul>
          {entries.map((entry) => (
            <EntryRow
              key={entry.key}
              entry={entry}
              action={
                entry.disconnect ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("Disconnect {brand}", { brand: entry.name })}
                    onClick={() => {
                      setOpen(false);
                      onDisconnect(entry);
                    }}
                    className="h-7 shrink-0 self-center rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-destructive [@media(pointer:coarse)]:h-11"
                  >
                    {t("Disconnect")}
                  </Button>
                ) : null
              }
            >
              <div className="truncate text-[11px] text-muted-foreground">
                {entry.identity ?? t("Connected")}
              </div>
            </EntryRow>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * "Disconnect TikTok?" before a connected entry's Disconnect runs. Stays open
 * on failure with the reason; closes once the status has refetched, so the
 * chip has already turned into "Connect …" behind it.
 */
function DisconnectConfirmDialog({
  entry,
  onClose,
}: {
  entry: ChipEntry | null;
  onClose: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The last entry shown, so the text stays put while the dialog closes.
  const [shown, setShown] = React.useState<ChipEntry | null>(entry);
  if (entry !== null && entry !== shown) {
    setShown(entry);
    setError(null);
  }

  const confirm = async () => {
    if (!shown?.disconnect) return;
    setBusy(true);
    setError(null);
    try {
      await shown.disconnect();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-w-md">
        {shown ? (
          <>
            <DialogHeader>
              <DialogTitle className="pr-8">
                {t("Disconnect {brand}?", { brand: shown.name })}
              </DialogTitle>
              <DialogDescription>
                {shown.account
                  ? t("This agent will stop using {account}. You can connect it again later.", {
                      account: shown.account,
                    })
                  : t(
                      "This agent will stop using its {brand} connection. You can connect it again later.",
                      { brand: shown.name },
                    )}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5 px-5 pb-4 text-xs leading-5 text-muted-foreground">
              {shown.shared ? <p>{t("Everyone who uses this agent loses this connection.")}</p> : null}
              {shown.deletesData ? (
                <p>{t("What this agent got from the account is deleted from its chats too.")}</p>
              ) : null}
              {error ? (
                <p role="alert" className="text-destructive">
                  {t("Couldn't disconnect: {error}", { error })}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => void confirm()}
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t("Disconnect")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** A single connection that needs action: its service mark and Connect, one click. */
function NeedsChip({
  entry,
  busy,
  disabled,
}: {
  entry: ChipEntry;
  busy: boolean;
  disabled?: boolean;
}) {
  const t = useT();
  const label =
    entry.state === "error"
      ? t("Reconnect {brand}", { brand: entry.name })
      : t("Connect {brand}", { brand: entry.name });
  return (
    <AskChip label={label} mark={<EntryMark entry={entry} />} warning={entry.state === "error"} onClick={() => void entry.connect()} disabled={disabled} busy={busy}>
      {entry.details.map((detail) => (
        <span
          key={detail.text}
          className={detail.warn ? "text-amber-600 dark:text-amber-400" : undefined}
        >
          {detail.text}
        </span>
      ))}
      <span>{entry.hint}</span>
    </AskChip>
  );
}

/**
 * Two or more connections that need action: one control with service marks
 * and a count, opening a list with a Connect button per row.
 */
function NeedsGroupChip({
  entries,
  busyKey,
  disabled,
}: {
  entries: readonly ChipEntry[];
  busyKey: string | null;
  disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled || busyKey !== null}
            className={cn(
              "h-8 max-w-full min-w-0 gap-2 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:h-11",
              entries.some((entry) => entry.state === "error") && "text-amber-700 dark:text-amber-400",
            )}
          />
        }
      >
        {busyKey ? (
          <Loader2 className="size-3 animate-spin" />
        ) : <ConnectionStatusDot />}
        <MarkStack entries={entries} />
        <span className="truncate">{t("Connect {n} accounts", { n: entries.length })}</span>
        <ChevronDown className="size-3 opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-1.5rem)] max-h-(--available-height) overflow-y-auto p-1.5">
        <div className="px-2 pb-0.5 pt-1 text-[11px] font-medium text-muted-foreground">
          {t("Needs connecting")}
        </div>
        <ul>
          {entries.map((entry) => (
            <EntryRow
              key={entry.key}
              entry={entry}
              action={
                entry.canManage ? (
                  <Button
                    size="sm"
                    variant="outline"
                    title={entry.hint}
                    disabled={disabled || busyKey !== null}
                    onClick={() => {
                      setOpen(false);
                      void entry.connect();
                    }}
                    className="h-7 shrink-0 gap-1 rounded-lg px-2.5 text-xs max-sm:h-11 [@media(pointer:coarse)]:h-11"
                  >
                    {busyKey === entry.key ? <Loader2 className="size-3 animate-spin" /> : null}
                    {entry.state === "error" ? t("Reconnect") : t("Connect")}
                  </Button>
                ) : null
              }
            >
              {entry.details.map((detail) => (
                <div
                  key={detail.text}
                  className={
                    detail.warn
                      ? "text-[11px] text-amber-600 dark:text-amber-400"
                      : "text-[11px] text-muted-foreground"
                  }
                >
                  {detail.text}
                </div>
              ))}
              {!entry.canManage ? (
                <div className="text-[11px] text-amber-700 dark:text-amber-400">
                  {entry.ownerOnly
                    ? t("This agent isn't connected yet. Ask the agent's owner to connect it.")
                    : t(
                        "This agent isn't connected yet. Ask an agent computer owner or admin to connect it.",
                      )}
                </div>
              ) : null}
            </EntryRow>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Connect action with the service's mark and a tooltip explaining what it does. */
function AskChip({
  label,
  mark,
  warning,
  onClick,
  disabled,
  busy,
  children,
}: {
  label: string;
  mark: React.ReactNode;
  warning?: boolean;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** Tooltip lines. */
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="sm"
            variant="ghost"
            onClick={onClick}
            disabled={disabled || busy}
            className={cn(
              "h-8 max-w-full min-w-0 gap-2 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:h-11",
              warning && "text-amber-700 dark:text-amber-400",
            )}
          />
        }
      >
        {busy ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <ConnectionStatusDot />
        )}
        {mark}
        <span className="truncate">{label}</span>
        <ChevronRight className="size-3 opacity-60" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs flex-col items-start gap-0.5">{children}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The viewer can't fix a missing/broken connection — say who can instead of
 * rendering an ask that would only dead-end for them.
 */
function CannotManageChip({ ownerOnly }: { ownerOnly?: boolean }) {
  const t = useT();
  const note = ownerOnly
    ? t("This agent isn't connected yet. Ask the agent's owner to connect it.")
    : t("This agent isn't connected yet. Ask an agent computer owner or admin to connect it.");
  return (
    <div
      className="flex min-h-8 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground"
      title={note}
    >
      <ConnectionStatusDot />
      <span className="min-w-0">{note}</span>
    </div>
  );
}
