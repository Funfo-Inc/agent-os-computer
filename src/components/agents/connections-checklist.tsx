"use client";

import * as React from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Check, MessagesSquare } from "lucide-react";

import { ClaudeCodeConnectCard } from "@/components/agents/agent-detail/claude-code-card";
import { GithubSignInCard } from "@/components/connect/github-sign-in-card";
import { ExaKeyConnectCard } from "@/components/agents/agent-detail/exa-key-card";
import { SalesforceAuthConnectCard } from "@/components/agents/agent-detail/salesforce-auth-card";
import { AwsAuthConnectCard } from "@/components/agents/agent-detail/aws-auth-card";
import { MfExpenseConnectCard } from "@/components/agents/agent-detail/mf-expense-card";
import { FacebookAuthConnectCard } from "@/components/agents/agent-detail/facebook-auth-card";
import { InstagramAuthConnectCard } from "@/components/agents/agent-detail/instagram-auth-card";
import { MetaAdsAuthConnectCard } from "@/components/agents/agent-detail/meta-ads-auth-card";
import { XAuthConnectCard } from "@/components/agents/agent-detail/x-auth-card";
import { LineConnectCard } from "@/components/agents/agent-detail/line-connect-card";
import { CliTokenConnectCard } from "@/components/agents/agent-detail/cli-token-card";
import { SlackAccessConnectCard } from "@/components/agents/agent-detail/slack-access-card";
import { FunfoPosConnectCard } from "@/components/agents/agent-detail/funfo-pos-card";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { LarkConnectCard } from "@/components/chat/lark-connect-card";
import { MemberOAuthConnectionCard } from "@/components/chat/member-oauth-card";
import {
  larkAppStepComplete,
  larkDomainsFromSkills,
  larkGrantStepComplete,
  larkLaneComplete,
} from "@/lib/agents/lark-auth";
import { readChatGrantAck, useChatGrantAckVersion } from "@/lib/connections/chat-grant-ack";
import {
  CONNECTION_LANES,
  isOauthPopupLane,
  type ConnectionLane,
  type ConnectionLaneId,
} from "@/lib/connections/lanes";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

/**
 * One checklist card for every authorization an agent needs — OAuth popups
 * (Google/freee), the funfo POS credential paste, and MCP sign-ins all render
 * as the same row: status circle ・ provider mark ・ name ・ state pill, with
 * the lane's own connect/manage UI under it. The header carries progress.
 * Nothing collapses: the card and every row are always open
 * (2026-11-25), so what a connection signs in through, and its reconnect and
 * disconnect, are never behind a click. Until then a fully connected agent
 * showed a slim confirmation bar, and connected rows started closed.
 *
 * Rendered identically by the agent detail Connections tab and the chat-page
 * agent hub — same component, same copy, only the container width differs.
 * Row bodies embed the existing per-lane cards in their chrome-less `row`
 * variant, so connect/disconnect logic (and React Query cache keys) stay
 * exactly where they were.
 */

export type ConnectionsChecklistItemState = "done" | "pending" | "error" | "unknown";

export type ConnectionsChecklistItem = {
  key: string;
  /** Provider headline — usually the untranslated brand name. */
  title: string;
  /** What this connection unlocks — one localized line. */
  subtitle?: string;
  logo: React.ReactNode;
  state: ConnectionsChecklistItemState;
  /** Compact "who/what is connected" line, shown in place of the subtitle once done. */
  identity?: string | null;
  /** Overrides the "Not connected" pill while pending — e.g. the lark grant
   * step reads "Grant in chat": guidance, not failure. */
  pendingLabel?: string;
  /** The lane's own connect/manage UI, shown under the row's header. */
  body: React.ReactNode;
};

function StatePill({
  state,
  pendingLabel,
}: {
  state: ConnectionsChecklistItemState;
  pendingLabel?: string;
}) {
  const t = useT();
  const styles: Record<ConnectionsChecklistItemState, { cls: string; dot: string; label: string }> = {
    done: {
      cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      dot: "bg-emerald-500",
      label: t("Connected"),
    },
    error: {
      cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
      dot: "bg-amber-500",
      label: t("Needs reconnect"),
    },
    pending: {
      cls: "border text-muted-foreground",
      dot: "bg-muted-foreground/50",
      label: t("Not connected"),
    },
    unknown: {
      cls: "border text-muted-foreground/60",
      dot: "bg-muted-foreground/30",
      label: t("Loading…"),
    },
  };
  const s = styles[state];
  const label = state === "pending" && pendingLabel ? pendingLabel : s.label;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-medium",
        s.cls,
      )}
    >
      <i className={cn("size-1.5 rounded-full", s.dot)} aria-hidden="true" />
      {label}
    </span>
  );
}

export function ConnectionsChecklist({
  items,
  variant = "card",
}: {
  items: ConnectionsChecklistItem[];
  /** "card" (default) is self-contained chrome for standalone placement (the
   * agent detail Connections tab). "embedded" drops the outer border/bg so
   * the checklist can live as a section INSIDE a host card (the chat hub's
   * hero) without card-in-card nesting. */
  variant?: "card" | "embedded";
}) {
  const t = useT();
  const doneCount = items.filter((i) => i.state === "done").length;
  const allDone = items.length > 0 && doneCount === items.length;

  if (items.length === 0) return null;

  return (
    // Named container: rows restack vertically below @[26rem] (the chat side
    // panel), while wide hosts (hub hero, detail tab) keep the inline row.
    <div
      className={cn(
        "@container/checklist",
        variant === "card" && "overflow-hidden rounded-xl border bg-card",
      )}
    >
      {/* flex-wrap + a title min-width: in a narrow host (the chat side
          panel) the count/progress block drops below the heading instead of
          squeezing it into per-character line breaks. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 px-4 pb-3 pt-3.5">
        {/* min-w-0 (not a fixed floor), so the heading never forces the row
            wider than a narrow host. The progress block wraps below via its
            own w-full. */}
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold tracking-tight">{t("Connection setup")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {allDone
              ? t("All connections are set up")
              : t("Each is a separate sign-in — complete all of them to unlock every tool.")}
          </p>
        </div>
        {/* Narrow container: a full-width progress line (count + stretching
            bar); wide: the compact right-aligned count-over-bar block. */}
        <div className="flex w-full items-center gap-2.5 @[26rem]/checklist:w-auto @[26rem]/checklist:shrink-0 @[26rem]/checklist:pt-0.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 @[26rem]/checklist:block @[26rem]/checklist:flex-none @[26rem]/checklist:text-right">
            <span className="text-[13px] font-semibold tabular-nums">
              {doneCount}
              <span className="font-medium text-muted-foreground">/{items.length}</span>
            </span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted @[26rem]/checklist:mt-1.5 @[26rem]/checklist:w-20 @[26rem]/checklist:flex-none">
              <div
                className="agent-os-progress-fill h-full rounded-full transition-all motion-reduce:transition-none"
                style={{ width: `${Math.round((doneCount / items.length) * 100)}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {items.map((item, index) => {
        return (
          <div key={item.key} className="border-t">
            <div className="flex w-full items-start gap-3 px-4 py-3 text-left @[26rem]/checklist:items-center">
              {/* Wide container only: the numbered step circle. In the narrow
                  vertical layout the state folds into a badge on the logo chip
                  instead — a second leading icon would eat the text's width
                  just to repeat what the badge already says. */}
              <span
                className={cn(
                  "hidden size-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold tabular-nums @[26rem]/checklist:flex",
                  item.state === "done"
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : item.state === "error"
                      ? "border-amber-500/60 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      : "border-muted-foreground/30 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                {item.state === "done" ? <Check className="size-3" strokeWidth={3} /> : index + 1}
              </span>
              <span className="relative shrink-0" aria-hidden="true">
                <span className="flex size-8 items-center justify-center overflow-hidden rounded-lg border bg-background">
                  {item.logo}
                </span>
                {/* Narrow container: presence-style state badge on the chip. */}
                <span
                  className={cn(
                    "absolute -bottom-1 -right-1 flex size-3.5 items-center justify-center rounded-full ring-2 ring-card @[26rem]/checklist:hidden",
                    item.state === "done"
                      ? "bg-emerald-500"
                      : item.state === "error"
                        ? "bg-amber-500"
                        : "bg-muted-foreground/40",
                  )}
                >
                  {item.state === "done" ? (
                    <Check className="size-2 text-white" strokeWidth={4} />
                  ) : item.state === "error" ? (
                    <span className="text-[8px] font-bold leading-none text-white">!</span>
                  ) : null}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-tight">
                  {item.title}
                </span>
                {(item.state === "done" && item.identity) || item.subtitle ? (
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {item.state === "done" && item.identity ? item.identity : item.subtitle}
                  </span>
                ) : null}
                {/* Narrow container: connected rows stay quiet (the badge +
                    identity already say it) — only an incomplete state earns
                    the loud pill, as the call to action. */}
                {item.state !== "done" ? (
                  <span className="mt-1.5 flex @[26rem]/checklist:hidden">
                    <StatePill state={item.state} pendingLabel={item.pendingLabel} />
                  </span>
                ) : null}
              </span>
              <span className="hidden shrink-0 @[26rem]/checklist:flex">
                <StatePill state={item.state} pendingLabel={item.pendingLabel} />
              </span>
            </div>
            <div className="px-4 pb-4 @[26rem]/checklist:pl-[92px]">{item.body}</div>
          </div>
        );
      })}
    </div>
  );
}

// --- lane status + item builders (shared by both surfaces) ------------------

/**
 * Minimal cross-lane view of a `/connections/{lane}` status payload — just
 * the fields the row header renders. The embedded card fetches the SAME query
 * key and reads its lane's full shape, so React Query serves ONE fetch when
 * both the row and its card are mounted, and the card's post-connect refresh
 * updates the row state for free.
 */
export type ConnectionLaneStatus = {
  /** Null when the lane cannot say (a sign-in kept on an agent computer that is asleep). */
  status?: string | null;
  /** Stamped by every lane route: can the VIEWER manage this connection? */
  canManage?: boolean;
  /** Stamped by every lane route: a private agent, managed by its owner alone. */
  ownerOnly?: boolean;
  /** Stamped by every lane route: a public agent, whose connection acts for everyone. */
  shared?: boolean;
  /** oauth-popup lanes: the connected account. */
  accountEmail?: string | null;
  /** funfo-pos: the connected organization + roster size. */
  orgId?: string | null;
  storeCount?: number | null;
  /** claude-code: masked hint of the connected token. */
  tokenHint?: string | null;
  /** exa: which key the agent resolves, and the masked hint of its own. */
  source?: "agent" | "workspace" | null;
  keyHint?: string | null;
  /** lark: stage machine instead of `status`, plus the granted scopes. */
  stage?: string;
  cliInstalled?: boolean;
  app?: string | null;
  userScopes?: string[];
  /** slack: the Slack member the agent works as, and their workspace. */
  userName?: string | null;
  teamName?: string | null;
  /** x: the account the agent posts as ("@brand"). */
  accountHandle?: string | null;
  /** facebook: the Page the agent posts on, by name. */
  pageName?: string | null;
  /** meta-ads: reports only, or reports and changes. */
  access?: "read" | "manage" | null;
  /** line: the Official Account's name and basic ID ("@038rxjgm"). */
  displayName?: string | null;
  basicId?: string | null;
};

/**
 * The current agent computer's tenant id (`null` until known), which every
 * `/api/admin/tenants/{id}/connections/{lane}` call addresses. The query is
 * shared with `useRuntimeResource` via the same cache key.
 */
export function useConnectionTenantId(): string | null {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const tenantQuery = useQuery({
    queryKey: settingsKeys.workspace(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: async ({ signal }) => {
      const r = await apiFetch("/api/admin/tenants", { cache: "no-store", signal });
      if (!r.ok) throw new Error(`Failed to load runtime: HTTP ${r.status}`);
      const body = (await r.json()) as { tenants: Array<{ id: string; slug: string }> };
      return body.tenants.find((tenant) => tenant.slug === workspaceSlug)?.id ?? null;
    },
  });
  return tenantQuery.data ?? null;
}

/** The React Query key prefix of one lane's status for one agent. */
export function connectionLaneStatusKey(laneId: ConnectionLaneId, agentSlug: string | null) {
  return settingsKeys.runtime(`connections:${laneId}:${agentSlug ?? "-"}`);
}

/**
 * One lane's status read for one agent: the key and the fetch every surface
 * shares (the checklist, the composer chips, the agent's profile card), so a
 * read on one is the others' cache.
 */
export function connectionLaneStatusQuery(
  apiFetch: ReturnType<typeof useWorkspaceApi>,
  tenantId: string | null,
  laneId: ConnectionLaneId,
  agentSlug: string | null,
) {
  return {
    queryKey: [...connectionLaneStatusKey(laneId, agentSlug), tenantId],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/${laneId}?agent=${encodeURIComponent(agentSlug as string)}`,
        { cache: "no-store", signal },
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as ConnectionLaneStatus;
    },
  };
}

/**
 * Status per REGISTRY lane for one agent (`null` while unknown). One
 * `useQueries` call covers every lane, enabled only for the ids in
 * `activeIds` (and only `checklistRow` lanes) — hook count stays fixed no
 * matter how many lanes the agent has.
 */
export function useConnectionLaneStatuses(
  agentSlug: string | null,
  activeIds: ReadonlySet<string>,
): Partial<Record<ConnectionLaneId, ConnectionLaneStatus | null>> {
  const apiFetch = useWorkspaceApi();
  const tenantId = useConnectionTenantId();
  const results = useQueries({
    queries: CONNECTION_LANES.map((lane) => ({
      ...connectionLaneStatusQuery(apiFetch, tenantId, lane.id, agentSlug),
      enabled: Boolean(
        tenantId && agentSlug && lane.checklistRow && activeIds.has(lane.id),
      ),
    })),
  });
  const map: Partial<Record<ConnectionLaneId, ConnectionLaneStatus | null>> = {};
  CONNECTION_LANES.forEach((lane, index) => {
    map[lane.id] = results[index]?.data ?? null;
  });
  return map;
}

function laneState(status: string | null | undefined): ConnectionsChecklistItemState {
  if (status == null) return "unknown";
  if (status === "active") return "done";
  if (status === "error") return "error";
  return "pending";
}

/**
 * Row state for one lane. Most lanes report `status`; lark reports its stage
 * machine — done mirrors the card's own `connected` check: signed in AND
 * every template-declared capability area (`laneScopes.lark`) granted, or —
 * when the template declares none — the app bound (`login` stage: the bot
 * identity is live, and the user grant is the agent's job to ask for in
 * chat, so it never gates the checklist).
 */
export function laneStateFor(
  lane: ConnectionLane,
  status: ConnectionLaneStatus | null,
  scopes: readonly string[],
): ConnectionsChecklistItemState {
  if (status === null) return "unknown";
  if (lane.id === "lark") {
    return larkLaneComplete(status.stage, scopes, status.userScopes) ? "done" : "pending";
  }
  return laneState(status.status ?? "pending");
}

export function laneLogo(lane: ConnectionLane): React.ReactNode {
  if (!lane.logo) {
    return (
      <span className="text-[10px] font-semibold text-muted-foreground">{lane.brand}</span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={lane.logo}
      alt=""
      className={cn(
        // White in dark too, so a dark brand mark (GitHub, X) stays visible.
        "object-contain dark:bg-white",
        // The Agent OS mark has no square frame of its own, so it sits larger in
        // the chip; provider favicons get the rounded-square treatment.
        lane.id === "funfo-pos" ? "size-5" : "size-[18px] rounded-[3px]",
      )}
    />
  );
}

export function laneIdentity(
  lane: ConnectionLane,
  status: ConnectionLaneStatus | null,
  t: ReturnType<typeof useT>,
): string | null {
  if (!status) return null;
  if (lane.id === "funfo-pos") {
    return status.status === "active" && status.orgId
      ? `${status.orgId} · ${t("{n} stores", { n: status.storeCount ?? 0 })}`
      : null;
  }
  if (lane.id === "claude-code") {
    return status.status === "active" && typeof status.tokenHint === "string"
      ? status.tokenHint
      : null;
  }
  if (
    lane.id === "exa" ||
    lane.id === "salesforce" ||
    lane.id === "aws" ||
    lane.id === "supabase" ||
    lane.id === "vercel" ||
    lane.id === "cloudflare"
  ) {
    // Which credential the agent resolves — its own (masked) or the shared
    // workspace one (exa: the key its searches bill against; salesforce: the
    // org auth URL its exports sign in with; aws: the IAM access key its
    // commands sign with; supabase / vercel / cloudflare: the token their CLI
    // acts as).
    // Both are working states, so the identity line is what tells them apart
    // at a glance.
    if (status.source === "agent") return status.keyHint?.trim() || t("This agent's own key");
    return status.source === "workspace" ? t("Agent computer key") : null;
  }
  if (lane.id === "x") {
    // The account the agent posts as: "@brand".
    return status.status === "active" ? status.accountHandle?.trim() || status.keyHint?.trim() || null : null;
  }
  if (lane.id === "facebook") {
    // The Page the agent posts on, by name.
    return status.status === "active" ? status.pageName?.trim() || status.keyHint?.trim() || null : null;
  }
  if (lane.id === "instagram") {
    // The account the agent posts as: "@brand".
    return status.status === "active" ? status.keyHint?.trim() || null : null;
  }
  if (lane.id === "meta-ads") {
    // What the token may do; the token itself is only a masked hint.
    if (status.status !== "active") return null;
    if (status.access === "manage") return t("Reports and changes");
    return status.access === "read" ? t("Reports only") : status.keyHint?.trim() || null;
  }
  if (lane.id === "slack") {
    // Who the agent works as, and where: "Mei Tanaka · Acme".
    if (status.status !== "active") return null;
    const parts = [status.userName, status.teamName]
      .map((part) => (typeof part === "string" ? part.trim() : ""))
      .filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : null;
  }
  if (lane.id === "line") {
    // The Official Account the agent runs: "Agent OS · @038rxjgm".
    if (status.status !== "active") return null;
    const parts = [status.displayName, status.basicId]
      .map((part) => (typeof part === "string" ? part.trim() : ""))
      .filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : null;
  }
  if (lane.id === "lark") {
    // The app label exists from the `login` stage on (app bound, bot live).
    return status.stage === "ready" || status.stage === "login"
      ? status.app?.trim() || null
      : null;
  }
  return status.accountEmail?.trim() || null;
}

/** The lane's connect/manage UI, embedded chrome-less as the row body. */
function laneBody(
  lane: ConnectionLane,
  agentSlug: string,
  scopes: readonly string[],
): React.ReactNode {
  // The Mac app has no GitHub app of ours: GitHub's own device-code sign-in,
  // made on the agent computer (github-sign-in-card.tsx).
  if (lane.id === "github" && isLocalEdition()) {
    return <GithubSignInCard agentSlug={agentSlug} />;
  }
  if (isOauthPopupLane(lane)) {
    return <MemberOAuthConnectionCard provider={lane.id} agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "funfo-pos") {
    return <FunfoPosConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "claude-code") {
    return <ClaudeCodeConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "exa") {
    return <ExaKeyConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "salesforce") {
    return <SalesforceAuthConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "aws") {
    return <AwsAuthConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "x") {
    return <XAuthConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "facebook") {
    return <FacebookAuthConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "instagram") {
    return <InstagramAuthConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "meta-ads") {
    return <MetaAdsAuthConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "mf-expense") {
    return <MfExpenseConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "line") {
    return <LineConnectCard agentSlug={agentSlug} />;
  }
  if (lane.id === "supabase" || lane.id === "vercel" || lane.id === "cloudflare") {
    return <CliTokenConnectCard lane={lane.id} agentSlug={agentSlug} />;
  }
  if (lane.id === "slack") {
    return <SlackAccessConnectCard agentSlug={agentSlug} variant="row" />;
  }
  if (lane.id === "lark") {
    return <LarkConnectCard agentSlug={agentSlug} domains={[...scopes]} variant="row" />;
  }
  return null;
}

/**
 * Behavior half of a lane's `chatGrantStep` declaration (the registry holds
 * the `chatGrantStep` flag — the step's copy is UNIFORM, owned by the items
 * builder below): how the step's capability
 * areas resolve, when each of the two rows counts as done, and the row
 * bodies. A new chat-granting provider (a future MCP lane, Slack, …) adds
 * its registry copy block plus an entry here; the items builder emits the
 * two-step split generically.
 */
type ChatGrantAdapter = {
  /** Capability areas the step grants: template scope first, else derived
   * from the agent row (lark: its `lark-*` skills). Empty ⇒ nothing to
   * grant ⇒ the lane keeps its single combined row. */
  grantDomains: (
    scopes: readonly string[],
    agent: { skill_names?: readonly string[] | null } | undefined,
  ) => string[];
  /** Step 1 done — the lane's own connect flow finished. */
  connectDone: (status: ConnectionLaneStatus) => boolean;
  /** Step 2 done — the in-chat grant landed. */
  grantDone: (status: ConnectionLaneStatus, domains: readonly string[]) => boolean;
  connectBody: (agentSlug: string, scopes: readonly string[]) => React.ReactNode;
  grantBody: (agentSlug: string, scopes: readonly string[]) => React.ReactNode;
};

const CHAT_GRANT_ADAPTERS: Partial<Record<ConnectionLaneId, ChatGrantAdapter>> = {
  lark: {
    grantDomains: (scopes, agent) =>
      scopes.length > 0 ? [...scopes] : larkDomainsFromSkills(agent?.skill_names),
    connectDone: (status) => larkAppStepComplete(status.stage),
    grantDone: (status, domains) =>
      larkGrantStepComplete(status.stage, domains, status.userScopes),
    connectBody: (agentSlug, scopes) => (
      <LarkConnectCard agentSlug={agentSlug} domains={[...scopes]} variant="row" step="app" />
    ),
    grantBody: (agentSlug, scopes) => (
      <LarkConnectCard agentSlug={agentSlug} domains={[...scopes]} variant="row" step="grant" />
    ),
  },
};

/**
 * Checklist items for the agent's connection lanes. Callers derive the lanes
 * (`connectionLanesForTools` / `connectionLanesForAgent`) and any per-lane
 * scopes (`resolveTemplateLaneScope` — e.g. the lark capability areas) so
 * each surface keeps its derivation semantics; the detail page appends its
 * MCP rows on top of these. Renders EVERY matched `checklistRow` lane —
 * multi-lane agents (e.g. Google + funfo POS) get one row per lane.
 *
 * A lane that declares `chatGrantStep` copy (registry) + a
 * `CHAT_GRANT_ADAPTERS` entry (here) splits into TWO steps when its adapter
 * resolves capability areas to grant: step 1 is the lane's own connect flow,
 * step 2 the in-chat grant — its pending pill reads as guidance, and only
 * the badge-level lane predicate (lark: `larkLaneComplete`, unchanged)
 * drives the needs-attention dot.
 */
export function useAgentAuthChecklistItems({
  agentSlug,
  lanes,
  laneScopes,
}: {
  agentSlug: string | null;
  lanes: readonly ConnectionLane[];
  /** Resolved per-lane scope lists (today: the lark domains to grant). */
  laneScopes?: Partial<Record<ConnectionLaneId, readonly string[]>>;
}): ConnectionsChecklistItem[] {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const activeIds = React.useMemo(() => new Set(lanes.map((lane) => lane.id)), [lanes]);
  const statuses = useConnectionLaneStatuses(agentSlug, activeIds);
  // Skill list feeds the grant step's domain suggestions when the template
  // declares no lark scope — same derivation as the card's copyable prompt.
  const { agents } = useRuntimeAgents();
  // Handing the setup prompt to the agent — sending it from the step, or
  // copying it to send by hand — marks a chat-grant step done (optimistic
  // ack, stamped by the prompt card); -1 until hydration so the ack read
  // stays off the server-rendered markup.
  const ackVersion = useChatGrantAckVersion();

  if (!agentSlug) return [];
  return lanes
    .filter((lane) => lane.checklistRow)
    .flatMap((lane): ConnectionsChecklistItem[] => {
      const status = statuses[lane.id] ?? null;
      const scopes = laneScopes?.[lane.id] ?? [];
      const single: ConnectionsChecklistItem = {
        key: `lane:${lane.id}`,
        title: t(lane.brand),
        // Name the step after what it unlocks, not the auth mechanism.
        subtitle: lane.subtitle ? t(lane.subtitle) : undefined,
        logo: laneLogo(lane),
        state: laneStateFor(lane, status, scopes),
        identity: laneIdentity(lane, status, t),
        body: laneBody(lane, agentSlug, scopes),
      };
      const adapter = lane.chatGrantStep ? CHAT_GRANT_ADAPTERS[lane.id] : undefined;
      if (!adapter) return [single];
      const grantDomains = adapter.grantDomains(
        scopes,
        agents.find((a) => a.slug === agentSlug),
      );
      // Nothing to grant (e.g. a bot-only lark agent) — keep the single row.
      if (grantDomains.length === 0) return [single];
      const domainsLabel = grantDomains.join(", ");
      const grantDone = status !== null && adapter.grantDone(status, grantDomains);
      // The request reached the agent (sent from the step, or copied to send
      // by hand) — assume the grant is being handled in chat and count the
      // step done. Real state wins once it reports done (identity upgrades
      // from "requested" to "granted"); disconnecting clears the ack.
      const grantAssumed =
        !grantDone &&
        ackVersion >= 0 &&
        readChatGrantAck(workspaceSlug, lane.id, agentSlug);
      return [
        {
          ...single,
          state:
            status === null
              ? "unknown"
              : adapter.connectDone(status)
                ? "done"
                : "pending",
          body: adapter.connectBody(agentSlug, scopes),
        },
        {
          key: `lane:${lane.id}:grant`,
          // One uniform action-named step for EVERY chat-granting lane —
          // the provider context comes from the lane row directly above and
          // the domains in the subtitle, so users learn the pattern once.
          // Named after the act, not the mechanism: the step's body sends the
          // ready-made request to the agent for you (copying is the fallback).
          title: t("Ask in chat"),
          subtitle: t("{domains} — requested in chat", { domains: domainsLabel }),
          logo: <MessagesSquare className="size-4 text-muted-foreground" />,
          state:
            grantDone || grantAssumed
              ? "done"
              : status === null
                ? "unknown"
                : "pending",
          // Assumed-done keeps identity null so the header falls back to the
          // truthful subtitle ("{domains} — requested in chat").
          identity: grantDone ? t("Granted: {domains}", { domains: domainsLabel }) : null,
          pendingLabel: t("Grant in chat"),
          body: adapter.grantBody(agentSlug, scopes),
        },
      ];
    });
}
