"use client";

import { ChevronRight, ShieldAlert } from "lucide-react";
import * as React from "react";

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
import {
  laneIdentity,
  laneLogo,
  laneStateFor,
  type ConnectionLaneStatus,
} from "@/components/agents/connections-checklist";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { LarkConnectCard } from "@/components/chat/lark-connect-card";
import { MemberOAuthConnectionCard } from "@/components/chat/member-oauth-card";
import { isPlainObject } from "@/components/chat/stream-parsers";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { larkAuthDomainsForAgent } from "@/lib/agents/lark-auth";
import { composeConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import { connectionLaneById, isOauthPopupLane, type ConnectionLane } from "@/lib/connections/lanes";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { settingsKeys } from "@/lib/query/keys";

/**
 * In-chat connect card for the `request_connection` tool — the agent's way of
 * bringing account connection INTO the conversation instead of sending the
 * user to the Connections tab. The card resolves the requested lane from the
 * connection-lane registry and embeds that lane's existing connect/manage body
 * (`variant="row"`, the same chrome-less form the ConnectionsChecklist rows
 * use), so OAuth popups, credential pastes and the Lark QR flow all run here
 * with zero new connect logic.
 *
 * Two-turn pattern like `browser_request_signin` (docs/plans/ask-user-tool.md
 * explains why never suspend/resume): the tool already ended the agent's turn;
 * the lane's live status — fetched on the SAME React Query key as the
 * checklist rows and composer chips — is the source of truth. When this mount
 * watches the lane go pending → connected, it sends the agent a plain
 * confirmation turn (`composeConnectionConnectedMessage`; the web bubble
 * renders it back as a chip). An already-connected card (including reloads of
 * old threads) collapses to a quiet one-liner and never re-sends.
 */

type ConnectionRequestArgs = {
  lane: string;
  note: string | null;
};

function argsFromParameters(parameters: unknown): ConnectionRequestArgs | null {
  if (!isPlainObject(parameters)) return null;
  const lane = typeof parameters.lane === "string" ? parameters.lane.trim() : "";
  if (!lane) return null;
  return {
    lane,
    note:
      typeof parameters.note === "string" && parameters.note.trim()
        ? parameters.note.trim()
        : null,
  };
}

function agentSlugFromToolResult(result?: string): string | null {
  const text = result?.trim();
  if (!text || !text.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(text) as { ok?: unknown; agent_slug?: unknown };
    if (parsed.ok !== true) return null;
    return typeof parsed.agent_slug === "string" && parsed.agent_slug ? parsed.agent_slug : null;
  } catch {
    return null;
  }
}

/** Did the tool run and refuse (no chat surface / unknown lane)? */
function toolRefused(result?: string): boolean {
  const text = result?.trim();
  if (!text || !text.startsWith("{")) return false;
  try {
    return (JSON.parse(text) as { ok?: unknown }).ok === false;
  } catch {
    return false;
  }
}

const EMPTY_SCOPES: readonly string[] = [];

export function CopilotConnectionRequestCard({
  parameters,
  result,
  followUps = true,
}: {
  parameters: unknown;
  result?: string;
  /**
   * Whether the card may send the agent messages besides the confirmation
   * (a lane's "ask the agent about this error"). A group card sends exactly
   * one message under a stable id, so a second one would take its place.
   */
  followUps?: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const sendUserMessage = React.useContext(ChatComposerContext);
  const { agents } = useRuntimeAgents();

  const args = React.useMemo(() => argsFromParameters(parameters), [parameters]);
  const agentSlug = React.useMemo(() => agentSlugFromToolResult(result), [result]);
  const refused = React.useMemo(() => toolRefused(result), [result]);
  // Lanes the card can complete here are exactly the checklist lanes;
  // browser-credential (checklistRow: false) has its own superior card
  // (`browser_request_signin`) and the tool refuses it server-side anyway.
  const lane = React.useMemo(() => {
    const resolved = args ? connectionLaneById(args.lane) : null;
    return resolved?.checklistRow ? resolved : null;
  }, [args]);

  // Same key as `useConnectionLaneStatuses` and the embedded row body, so the
  // card, the checklist rows and the composer chips all ride ONE fetch — and
  // the row body's own post-connect refresh flips this card's state for free.
  const laneId = lane?.id ?? "unknown";
  const { data: status } = useRuntimeResource<ConnectionLaneStatus | null>(
    settingsKeys.runtime(`connections:${laneId}:${agentSlug ?? "pending"}`),
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        if (!agentSlug || laneId === "unknown") return null;
        const r = await apiFetch(
          `/api/admin/tenants/${id}/connections/${laneId}?agent=${encodeURIComponent(agentSlug)}`,
          { cache: "no-store", signal },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as ConnectionLaneStatus;
      },
      [apiFetch, agentSlug, laneId],
    ),
  );

  const scopes = React.useMemo(() => {
    if (lane?.id !== "lark" || !agentSlug) return EMPTY_SCOPES;
    const row = agents.find((a) => a.slug === agentSlug);
    return larkAuthDomainsForAgent(agentSlug, row?.template_id);
  }, [agents, agentSlug, lane?.id]);

  const state = lane ? laneStateFor(lane, status ?? null, scopes) : "unknown";

  // The confirmation turn fires only on a pending → connected transition THIS
  // mount observed — a reload of an already-connected card must stay silent.
  const wasPendingRef = React.useRef(false);
  const confirmedRef = React.useRef(false);
  const [typeToContinue, setTypeToContinue] = React.useState(false);
  React.useEffect(() => {
    if (!lane || !status) return;
    if (state === "pending" || state === "error") {
      wasPendingRef.current = true;
      return;
    }
    if (state !== "done" || !wasPendingRef.current || confirmedRef.current) return;
    confirmedRef.current = true;
    const message = composeConnectionConnectedMessage({
      lane: lane.id,
      // English on purpose: the agent reads this turn; the chat renders the
      // parsed brand through t() (agent-os-copilot-user-message.tsx).
      brand: lane.brand,
      account: laneIdentity(lane, status, t),
    });
    if (sendUserMessage) {
      void sendUserMessage(message);
    } else {
      setTypeToContinue(true);
    }
  }, [lane, sendUserMessage, state, status, t]);

  if (!args || refused) {
    // Args still streaming/malformed, or the tool itself refused (no chat
    // surface, unknown lane) and told the agent so — nothing to render.
    return null;
  }

  const settled = typeof result === "string" && result.trim().length > 0;
  if (!lane) {
    // The tool result vouched for the lane, but this (older?) app build's
    // registry doesn't know it — a slim honest note beats a dead card.
    if (!settled) return null;
    return (
      <div
        data-tool-card="true"
        data-tool-name="request_connection"
        data-tool-status="err"
        className="agent-os-tool-row"
      >
        <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
          <ShieldAlert className="size-3 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 truncate text-muted-foreground">
            {t(
              "This agent asked for a connection this agent computer doesn't recognize ({lane}). Open the agent's Connections tab instead.",
              { lane: args.lane },
            )}
          </span>
        </div>
      </div>
    );
  }

  const identity = laneIdentity(lane, status ?? null, t);

  if (state === "done") {
    // Connected — whether just now through this card, from another surface,
    // or long before this thread was reopened. One quiet line, no buttons.
    return (
      <div
        data-tool-card="true"
        data-tool-name="request_connection"
        data-tool-status="connected"
        className="agent-os-tool-row"
      >
        <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
          <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
          <span className="agent-os-tool-row-name shrink-0 font-medium text-foreground/80">
            {t("Connected")}
          </span>
          <span className="shrink-0 text-[10.5px] text-muted-foreground">{t(lane.brand)}</span>
          {identity ? (
            <span className="min-w-0 truncate text-[10.5px] text-muted-foreground/80">
              {identity}
            </span>
          ) : null}
          {typeToContinue ? (
            <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
              {t("Connected — send a message to continue.")}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      data-tool-card="true"
      data-tool-name="request_connection"
      data-tool-status="pending"
      className="my-2 max-w-md overflow-hidden rounded-xl border bg-card shadow-sm"
    >
      <div className="flex items-center gap-2.5 border-b bg-muted/40 px-3 py-2">
        <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          {laneLogo(lane)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">{t(lane.brand)}</div>
          {lane.subtitle ? (
            <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">
              {t(lane.subtitle)}
            </div>
          ) : null}
        </div>
        {state === "error" ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-400">
            <i className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
            {t("Needs reconnect")}
          </span>
        ) : null}
      </div>
      <div className="space-y-2 px-3 py-2.5">
        {args.note ? <p className="text-xs leading-5">{args.note}</p> : null}
        {agentSlug ? (
          <ConnectionLaneBody
            lane={lane}
            agentSlug={agentSlug}
            scopes={scopes}
            onAskAgent={followUps && sendUserMessage ? (message) => void sendUserMessage(message) : null}
          />
        ) : (
          <p className="text-[11px] text-muted-foreground">{t("Preparing the card…")}</p>
        )}
      </div>
    </div>
  );
}

/** The lane's own connect/manage UI, embedded chrome-less (checklist-row form). */
function ConnectionLaneBody({
  lane,
  agentSlug,
  scopes,
  onAskAgent,
}: {
  lane: ConnectionLane;
  agentSlug: string;
  scopes: readonly string[];
  onAskAgent: ((message: string) => void) | null;
}) {
  // The Mac app has no GitHub app of ours: GitHub's own device-code sign-in,
  // made on the agent computer (github-sign-in-card.tsx).
  if (lane.id === "github" && isLocalEdition()) {
    return <GithubSignInCard agentSlug={agentSlug} />;
  }
  if (isOauthPopupLane(lane)) {
    return (
      <MemberOAuthConnectionCard
        provider={lane.id}
        agentSlug={agentSlug}
        variant="row"
        surface="chat"
        onAskAgent={onAskAgent}
      />
    );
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
    return <FacebookAuthConnectCard agentSlug={agentSlug} variant="row" surface="chat" onAskAgent={onAskAgent} />;
  }
  if (lane.id === "instagram") {
    return <InstagramAuthConnectCard agentSlug={agentSlug} variant="row" surface="chat" onAskAgent={onAskAgent} />;
  }
  if (lane.id === "meta-ads") {
    return <MetaAdsAuthConnectCard agentSlug={agentSlug} variant="row" surface="chat" onAskAgent={onAskAgent} />;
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
