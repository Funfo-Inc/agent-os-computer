"use client";

/**
 * Per-AGENT Lark authorization card — the UI front door to the same per-agent
 * lark-cli flow the in-chat `lark_auth_setup` / `lark_auth_confirm` tools
 * drive. Rendered for agents that carry the Lark auth tools (see
 * `agentUsesLarkAuth`) on both chat surfaces, the way
 * `MemberOAuthConnectionCard` covers GBP/freee agents:
 *
 *   - The agent hub ("start a conversation" page) — `variant="section"`, a
 *     full-width card among the hub's sections.
 *   - The live conversation thread — `variant="chip"`, a compact pill inside
 *     the composer's bottom row. A pill has no room for an inline QR, so in
 *     chip mode the scan flow runs in a modal dialog instead; closing the
 *     dialog cancels the flow.
 *
 * Lark has no web-OAuth popup to open: authorization is a scan-a-QR device
 * flow whose stages run on the runtime (app configuration → user grant), so
 * this card renders the verification URL as an inline QR (`QrCard`) and POLLS
 * the confirm endpoint until the stage lands — the user never has to type
 * "done". The card runs ONE scan per flow:
 *
 *   - `connect` — the `config` stage only. It creates (or binds) the agent's
 *     own Lark app; the bot identity works from here. The card deliberately
 *     does NOT chain into `auth login`: the user sign-in + permission grant
 *     is the agent's own job, asked for in chat and scoped to what its work
 *     actually needs (the old auto-chained grant fell back to the CLI's
 *     broad `--recommend` catalog for template-less agents).
 *   - `grant` — the fallback for finishing here instead of chat: one
 *     device-flow scan that signs the user in and grants the suggested
 *     domains (template scope, else the agent's `lark-*` skills). Only when
 *     no domain can be inferred does it fall back to the generic
 *     `--recommend` login.
 *
 * Route: GET/POST /api/admin/tenants/{id}/lark-auth (status / start /
 * confirm), same permission model as the other connection cards — owners and
 * admins manage any agent, members their own.
 */
import { ArrowUp, Check, Copy, Loader2, RotateCw, ShieldAlert } from "lucide-react";
import * as React from "react";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { QrCard } from "@/components/chat/qr-card";
import { useStartAgentChat } from "@/components/chat/use-start-agent-chat";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { larkDomainLooksGranted, larkDomainsFromSkills } from "@/lib/agents/lark-auth";
import { clearChatGrantAck, stampChatGrantAck } from "@/lib/connections/chat-grant-ack";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

type LarkAuthStage = "config" | "login" | "permissions" | "ready";

type LarkAuthStatus = {
  stage: LarkAuthStage;
  cliInstalled: boolean;
  app: string | null;
  userScopes: string[];
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

type LarkAuthStart = {
  stage: LarkAuthStage;
  status: "awaiting_authorization" | "ready" | "invalid_request" | "needs_config" | "cli_missing" | "unavailable";
  url: string | null;
  user_code: string | null;
  message: string;
};

type LarkAuthConfirm = {
  stage: LarkAuthStage;
  status: "ok" | "pending";
  next_stage: LarkAuthStage;
  message: string;
};

type FlowState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "scanning"; stage: LarkAuthStage; url: string; userCode: string | null }
  // The scan/approval is confirmed; the fresh status is still being fetched.
  // Rendered as its own success-ish state so the card NEVER regresses to the
  // disconnected view between "confirm ok" and the (slow, runtime-exec-backed)
  // status refresh landing — that flash read as "it failed".
  | { phase: "finalizing" }
  | { phase: "error"; message: string };

function stageLabel(stage: LarkAuthStage, t: (key: string, vars?: Record<string, string | number>) => string): string {
  if (stage === "config") return t("Create the Lark app");
  if (stage === "login") return t("Sign in to Lark");
  return t("Approve permissions");
}

/**
 * The in-flow body shared by the hub card and the chat-chip dialog. Every
 * flow is a single scan now, but the two flows' QRs look identical from
 * inside Lark, so each still says what THIS scan does.
 */
function LarkFlowProgress({ flow }: { flow: FlowState }): React.ReactElement | null {
  const t = useT();
  if (flow.phase === "starting") {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        {t("Waiting for you to finish in Lark…")}
      </div>
    );
  }
  if (flow.phase === "finalizing") {
    return (
      <div className="flex items-center gap-2 text-xs">
        <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="font-medium">{t("Approved — finishing the connection…")}</span>
        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (flow.phase !== "scanning") return null;
  return (
    <div className="space-y-2">
      <div className="space-y-0.5">
        <p className="text-xs font-medium">{stageLabel(flow.stage, t)}</p>
        <p className="text-xs text-muted-foreground">
          {flow.stage === "config"
            ? t("This scan creates the agent's own app in your Lark organization.")
            : t("Scan to sign in and approve the agent's permissions.")}
        </p>
      </div>
      <QrCard url={flow.url} userCode={flow.userCode} />
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        {t(
          "Scan with the Lark app (or open the link), approve, and this card will update by itself.",
        )}
      </div>
    </div>
  );
}

const POLL_INTERVAL_MS = 5_000;
// Stop polling after ~4 minutes — Lark verification links expire around then,
// so past this point the QR no longer scans and a restart is the honest offer.
const POLL_BUDGET = 48;

/**
 * The ready-made setup request for the in-chat half of setup, with both ways
 * to deliver it: the primary button STARTS the chat — a fresh thread with this
 * request already sent, so the agent is working by the time the thread opens —
 * and the copy button keeps the manual path (paste into an existing thread, or
 * hand the text to someone else).
 *
 * Two prompt variants: before the app exists it asks for the FULL chat setup;
 * once the app is connected (`grantOnly` — the card's own scan is done) it asks
 * for just the sign-in + permission grant. The permission domains ride along so
 * the agent bundles the whole grant into ONE scan: the template's declared
 * scope when the card got one, else the domains implied by the agent's `lark-*`
 * skills.
 */
function LarkSetupPrompt({
  agentSlug,
  domains,
  grantOnly = false,
  showLead = true,
}: {
  agentSlug: string;
  domains: string[];
  /** The app is already configured — ask only for the permission grant. */
  grantOnly?: boolean;
  /** Off where the host already introduced the chat route in its own line —
   * two "you can do this in chat" sentences in a row read as a stutter. */
  showLead?: boolean;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { agents } = useRuntimeAgents();
  const { startChat, starting } = useStartAgentChat();
  const [copied, setCopied] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const suggested =
    domains.length > 0
      ? domains
      : larkDomainsFromSkills(
          agents.find((a) => a.slug === agentSlug)?.skill_names,
        );
  const prompt = grantOnly
    ? suggested.length > 0
      ? t(
          "Request the {domains} Lark permissions your job needs, together in one QR scan.",
          { domains: suggested.join(", ") },
        )
      : t("Request the Lark permissions your tasks need, together in one QR scan.")
    : suggested.length > 0
      ? t(
          "Set up Lark for yourself: guide me through the first-time setup (app creation and sign-in), then request the {domains} permissions together in one QR scan.",
          { domains: suggested.join(", ") },
        )
      : t(
          "Set up Lark for yourself: guide me through the first-time setup (app creation and sign-in), and bundle any permissions your tasks need into one QR scan.",
        );

  // A member who can't run this agent (someone else's private agent) would get
  // a 403 on send — for them the request is text to hand over, not an action.
  const canRun = agents.find((a) => a.slug === agentSlug)?.can_run !== false;

  const send = async () => {
    setSendError(null);
    try {
      await startChat(agentSlug, prompt);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
      return;
    }
    // Sending IS the chat-grant step's completing act — the checklist marks
    // the step done from this ack; the runtime's real grant state supersedes.
    stampChatGrantAck(workspaceSlug, "lark", agentSlug);
    setSent(true);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      // Older/locked-down contexts: fall back to the selection trick.
      const area = document.createElement("textarea");
      area.value = prompt;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    // Copying counts the same as sending: the user is taking the request to
    // the agent themselves, so the step stops nagging.
    stampChatGrantAck(workspaceSlug, "lark", agentSlug);
    // Stays copied: the footer's "paste it into the chat" line is the
    // standing next-step guidance, not a 2-second toast.
    setCopied(true);
  };

  return (
    <div className="space-y-2">
      {showLead ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {canRun
            ? grantOnly
              ? t("Grant them in chat — send this request to the agent:")
              : t("Or set it up in chat — send this request to the agent:")
            : grantOnly
              ? t("Grant them in chat — copy this request and send it to the agent:")
              : t("Or set it up in chat — copy this request and send it to the agent:")}
        </p>
      ) : null}
      {/* Styled as the message the user is about to send: the request in a
          bubble, the ways to deliver it in a quiet footer rail underneath. */}
      <div className="overflow-hidden rounded-xl border bg-background">
        <p className="px-3 py-2.5 text-xs leading-5 text-foreground/90">{prompt}</p>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t bg-muted/30 px-2 py-1.5">
          {canRun ? (
            <Button
              size="sm"
              onClick={() => void send()}
              disabled={starting || sent}
              className="shrink-0 gap-1.5 rounded-full text-[11px]"
            >
              {starting ? (
                <Loader2 className="size-3 animate-spin" />
              ) : sent ? (
                <Check className="size-3" />
              ) : (
                <ArrowUp className="size-3" />
              )}
              {starting ? t("Starting…") : sent ? t("Opening chat…") : t("Ask the agent")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void copy()}
            className={cn(
              // Same px as the primary so their left edges line up when the
              // rail wraps them onto separate lines (narrow side panel).
              "shrink-0 gap-1.5 text-[11px] font-medium",
              copied
                ? "text-emerald-600 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-400"
                : "text-muted-foreground",
            )}
          >
            {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            {copied ? t("Copied") : t("Copy")}
          </Button>
          {copied ? (
            <span className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
              {t("Paste it into the agent's chat and send it.")}
            </span>
          ) : null}
        </div>
      </div>
      {sendError ? (
        <p className="text-[11px] leading-4 text-rose-700 dark:text-rose-300">
          {t("Couldn't start the chat: {error}", { error: sendError })}
        </p>
      ) : null}
    </div>
  );
}

export function LarkConnectCard({
  agentSlug,
  domains = [],
  variant = "section",
  step,
}: {
  agentSlug: string;
  /** Capability areas to grant after setup (lark-cli --domain names). */
  domains?: string[];
  /** `row` = chrome-less body for a ConnectionsChecklist row (no card frame). */
  variant?: "section" | "chip" | "row";
  /** Split-checklist rows (`variant="row"` only): `app` = the app scan
   * (step 1), `grant` = the sign-in + permission grant (step 2, chat-first).
   * Unset keeps the combined single-row body for agents with nothing to
   * grant. */
  step?: "app" | "grant";
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, refresh } = useRuntimeResource<LarkAuthStatus>(
    settingsKeys.runtime(`connections:lark:${agentSlug}`),
    async (id, signal) => {
      const r = await apiFetch(
        `/api/admin/tenants/${id}/connections/lark?agent=${encodeURIComponent(agentSlug)}`,
        { cache: "no-store", signal },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      return (await r.json()) as LarkAuthStatus;
    },
  );

  const [flow, setFlow] = React.useState<FlowState>({ phase: "idle" });
  // Monotonic run id: bumping it cancels any in-flight polling loop (the loop
  // re-checks before every step), covering cancel, restart, and unmount.
  const runRef = React.useRef(0);
  React.useEffect(
    () => () => {
      runRef.current += 1;
    },
    [],
  );

  const post = React.useCallback(
    async (body: Record<string, unknown>): Promise<Record<string, unknown>> => {
      if (!tenantId) throw new Error("agent computer not resolved yet");
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/lark`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentSlug, ...body }),
      });
      const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) {
        throw new Error(typeof json.error === "string" ? json.error : `HTTP ${r.status}`);
      }
      return json;
    },
    [apiFetch, tenantId, agentSlug],
  );

  /**
   * Run ONE single-scan flow and stop.
   *
   *   - `connect`: the config stage — creates the agent's Lark app. It does
   *     NOT chain into a login/grant; the sign-in + permissions are the
   *     agent's job to request in chat (or the explicit `grant` fallback).
   *   - `grant`: one device-flow scan that signs the user in and grants
   *     `wantDomains`. With no domains to suggest, this falls back to the
   *     generic recommended-scope login — only ever from an explicit click.
   */
  const runFlow = React.useCallback(
    async (run: number, mode: "connect" | "grant", wantDomains: string[]) => {
      const active = () => runRef.current === run;
      try {
        setFlow({ phase: "starting" });
        const askDomains = mode === "grant" && wantDomains.length > 0;
        const started = (await post({
          action: "start",
          ...(askDomains ? { domains: wantDomains } : {}),
        })) as unknown as LarkAuthStart;
        if (!active()) return;

        if (started.status === "ready") {
          setFlow({ phase: "finalizing" });
          await refresh();
          if (active()) setFlow({ phase: "idle" });
          return;
        }
        if (started.status !== "awaiting_authorization" || !started.url) {
          setFlow({ phase: "error", message: started.message });
          return;
        }
        if (mode === "connect" && started.stage !== "config") {
          // The app is already configured (stale status) — nothing to scan
          // here; the grant belongs to chat / the explicit grant button.
          setFlow({ phase: "finalizing" });
          await refresh();
          if (active()) setFlow({ phase: "idle" });
          return;
        }
        setFlow({
          phase: "scanning",
          stage: started.stage,
          url: started.url,
          userCode: started.user_code,
        });
        for (let i = 0; i < POLL_BUDGET; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
          if (!active()) return;
          const confirmed = (await post({ action: "confirm", stage: started.stage })) as unknown as LarkAuthConfirm;
          if (!active()) return;
          if (confirmed.status === "ok") {
            // Hold the success state through the status refetch — dropping to
            // idle first rendered the DISCONNECTED view for the seconds the
            // runtime-exec-backed status read takes.
            setFlow({ phase: "finalizing" });
            await refresh();
            if (active()) setFlow({ phase: "idle" });
            return;
          }
        }
        if (active()) {
          setFlow({ phase: "error", message: t("Authorization timed out — start again.") });
        }
      } catch (err) {
        if (runRef.current === run) {
          setFlow({ phase: "error", message: err instanceof Error ? err.message : String(err) });
        }
      }
    },
    [post, refresh, t],
  );

  // Domains the grant flow should request: the template's declared scope
  // when the card got one, else what the agent's `lark-*` skills imply —
  // same derivation as the copyable prompt, so both paths grant the same set.
  const { agents } = useRuntimeAgents();
  const suggestedDomains = React.useMemo(
    () =>
      domains.length > 0
        ? domains
        : larkDomainsFromSkills(agents.find((a) => a.slug === agentSlug)?.skill_names),
    [domains, agents, agentSlug],
  );

  const beginConnect = React.useCallback(() => {
    const run = (runRef.current += 1);
    void runFlow(run, "connect", []);
  }, [runFlow]);

  const beginGrant = React.useCallback(() => {
    const run = (runRef.current += 1);
    void runFlow(run, "grant", suggestedDomains);
  }, [runFlow, suggestedDomains]);

  const cancel = React.useCallback(() => {
    runRef.current += 1;
    setFlow({ phase: "idle" });
  }, []);

  // Disconnect undoes the topmost connected layer (the server decides from
  // the stage): signed in → sign the user out, app config stays; app-bound
  // only → unbind the app so the card returns to "not connected". Mirrors
  // member-oauth-card's onDisconnect.
  const [disc, setDisc] = React.useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const disconnect = React.useCallback(async () => {
    if (!tenantId) return;
    setDisc({ busy: true, error: null });
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/lark?agent=${encodeURIComponent(agentSlug)}`,
        { method: "DELETE" },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      setDisc({ busy: false, error: null });
      // The assumed-done chat-grant step must not survive a disconnect.
      clearChatGrantAck(workspaceSlug, "lark", agentSlug);
      await refresh();
    } catch (err) {
      setDisc({ busy: false, error: err instanceof Error ? err.message : String(err) });
    }
  }, [apiFetch, tenantId, agentSlug, refresh, workspaceSlug]);

  // Stay quiet until the status is known — avoids flashing a "connect" prompt
  // at someone whose agent is already authorized.
  if (!data) return null;

  const canManage = data.canManage !== false;
  // Who to ask when the viewer can't connect: a private agent's owner alone.
  const askToConnect = data.ownerOnly
    ? t("Ask the agent's owner to connect Lark for this agent.")
    : t("Ask an agent computer owner/admin (or the agent's owner) to connect Lark for this agent.");
  // Template-declared domains still missing from the user grant — the card's
  // REQUIRED set. Skills-derived suggestions feed the grant/prompt, but only
  // a template scope gates "connected": the job genuinely can't run without.
  const missingDomains = domains.filter(
    (domain) => !larkDomainLooksGranted(domain, data.userScopes ?? []),
  );
  // App bound, bot identity live, no user signed in — the app scan is done
  // and what remains (sign-in + permission grant) belongs to chat.
  const appBound = data.stage === "login";
  // Connected = the job can run: signed in with every required domain, or —
  // with nothing declared required — the app itself, with permissions
  // granted on demand in chat.
  const connected =
    (data.stage === "ready" && missingDomains.length === 0) ||
    (appBound && domains.length === 0);

  if (variant === "row" && step === "grant") {
    // Step 2 of the split checklist — a STANDALONE copy-the-prompt step. No
    // QR here at all: the grant happens in chat (the agent bundles it into
    // one scan there). Copying the request is the step's completing act
    // (`stampChatGrantAck` above marks the row done); the runtime's real
    // grant state supersedes the ack once it lands.
    if (!data.cliInstalled) {
      return (
        <p className="max-w-prose text-xs leading-5 text-muted-foreground">
          {t("Connect the Lark app first — permissions are granted after that.")}
        </p>
      );
    }
    const granted =
      data.stage === "ready" &&
      suggestedDomains.every((domain) =>
        larkDomainLooksGranted(domain, data.userScopes ?? []),
      );
    if (granted) {
      return (
        <div className="max-w-prose space-y-3">
          <p className="text-xs leading-5 text-muted-foreground">
            {suggestedDomains.length > 0
              ? t("Granted: {domains}", { domains: suggestedDomains.join(", ") })
              : t("Lark connected")}
          </p>
          {disc.error ? (
            <p className="text-[11px] text-rose-700 dark:text-rose-300">{disc.error}</p>
          ) : null}
          {canManage ? (
            // DELETE undoes the topmost layer — at `ready` that's the user
            // sign-in, so this returns the lane to app-bound, grant pending.
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void disconnect()}
              disabled={disc.busy || !tenantId}
              className="gap-1.5 text-muted-foreground"
            >
              {disc.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("Disconnect")}
            </Button>
          ) : null}
        </div>
      );
    }
    if (!canManage) {
      return (
        <p className="max-w-prose text-xs leading-5 text-muted-foreground">
          {askToConnect}
        </p>
      );
    }
    const needsApp = data.stage === "config";
    return (
      <div className="max-w-prose space-y-2.5">
        {needsApp ? (
          // This line already offers the chat route, so the prompt below drops
          // its own lead and goes straight to the request.
          <p className="text-xs leading-5 text-muted-foreground">
            {t("Connect the Lark app first — or have the agent run the whole setup from chat:")}
          </p>
        ) : null}
        <LarkSetupPrompt
          agentSlug={agentSlug}
          domains={domains}
          grantOnly={!needsApp}
          showLead={!needsApp}
        />
      </div>
    );
  }

  if (variant === "row") {
    // Checklist row body: the row header already carries the brand, state
    // pill and identity, so this is just the context line, the QR flow, and
    // the manage actions — same content as the section card, no frame.
    // `step === "app"` is the split-checklist app row: it stops at the app
    // scan (the grant lives in its own row); unset is the combined body.
    const appOnly = step === "app";
    if (!data.cliInstalled) {
      return (
        <div className="max-w-prose space-y-3">
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              "The Lark tool isn't installed in this agent computer yet. Install it from Settings → CLI, then come back to connect.",
            )}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => updateShellUrl(buildModuleUrl(workspaceSlug, "settings", "CLI tools"))}
          >
            {t("Open CLI settings")}
          </Button>
        </div>
      );
    }
    const rowDone = appOnly ? data.stage !== "config" : connected;
    if (rowDone && flow.phase === "idle") {
      return (
        <div className="max-w-prose space-y-3">
          <p className="text-xs leading-5 text-muted-foreground">
            {data.app ? t("App: {app}", { app: data.app }) : t("Lark connected")}
            {data.shared
              ? ` ${t("This shared agent acts with this Lark account for every member.")}`
              : null}
          </p>
          {!appOnly && appBound ? (
            // Bot-only connection: further sign-in/permissions are asked for
            // in chat — hand the visitor the ready-made request.
            <LarkSetupPrompt agentSlug={agentSlug} domains={domains} grantOnly />
          ) : null}
          {disc.error ? (
            <p className="text-[11px] text-rose-700 dark:text-rose-300">{disc.error}</p>
          ) : null}
          {/* Split app row: DELETE undoes the TOPMOST layer, so unbinding the
              app is only offered while the app IS the top layer (`login`) —
              once signed in, the grant row's Disconnect peels that first. */}
          {canManage && (!appOnly || appBound) ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void disconnect()}
              disabled={disc.busy || !tenantId}
              className="gap-1.5 text-muted-foreground"
            >
              {disc.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {appBound ? t("Disconnect app") : t("Disconnect")}
            </Button>
          ) : null}
        </div>
      );
    }
    if (!canManage) {
      return (
        <p className="max-w-prose text-xs leading-5 text-muted-foreground">
          {askToConnect}
        </p>
      );
    }
    const needsApp = data.stage === "config";
    return (
      <div className="max-w-prose space-y-3">
        <p className="text-xs leading-5 text-muted-foreground">
          {needsApp
            ? t(
                "Connecting takes one QR scan — it creates the agent's own Lark app. The agent then asks in chat for the sign-in and permissions its job needs.",
              )
            : t(
                "The app is connected. What's left — sign-in and permissions — is granted in chat, or with the button here.",
              )}
        </p>
        {flow.phase === "error" ? (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">{flow.message}</p>
        ) : null}
        {flow.phase === "starting" || flow.phase === "scanning" || flow.phase === "finalizing" ? (
          <>
            <LarkFlowProgress flow={flow} />
            {/* No Cancel while finalizing — the approval already happened. */}
            {flow.phase !== "finalizing" ? (
              <Button size="sm" variant="outline" onClick={cancel}>
                {t("Cancel")}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button
              size="sm"
              onClick={needsApp ? beginConnect : beginGrant}
              disabled={!tenantId}
              className="gap-1.5"
            >
              {flow.phase === "error" ? <RotateCw className="size-3.5" /> : null}
              {flow.phase === "error"
                ? t("Start over")
                : needsApp
                  ? t("Connect Lark")
                  : t("Grant Lark access")}
            </Button>
            {/* Split app row: the chat-setup prompt lives in the grant row. */}
            {!appOnly ? (
              <LarkSetupPrompt agentSlug={agentSlug} domains={domains} grantOnly={!needsApp} />
            ) : null}
          </>
        )}
      </div>
    );
  }

  if (variant === "chip") {
    // Compact pill living inside the composer's bottom row (next to the GBP/
    // freee chip — see member-oauth-card.tsx for the pattern). Space is shared
    // with the textarea, so long-form context rides tooltips, and the QR scan
    // runs in a dialog instead of expanding inline.
    if (!data.cliInstalled) {
      const note = t(
        "The Lark tool isn't installed in this agent computer yet. Install it from Settings → CLI, then come back to connect.",
      );
      return (
        <Button
          size="sm"
          variant="outline"
          title={note}
          onClick={() =>
            updateShellUrl(buildModuleUrl(workspaceSlug, "settings", "CLI tools"))
          }
          className="ml-2 h-7 max-w-[260px] shrink-0 gap-1.5 rounded-full px-2.5 text-[11px]"
        >
          <ShieldAlert className="size-3 text-amber-600 dark:text-amber-400" />
          {t("Open CLI settings")}
        </Button>
      );
    }
    if (connected && flow.phase === "idle") {
      // Dot + brand only — the connected app/account details ride a real
      // Tooltip (same compact treatment as the member-oauth chip; native
      // `title` keeps getting its hover timer reset by composer re-renders).
      const lines = [
        t("Lark connected"),
        data.app ? t("App: {app}", { app: data.app }) : null,
        appBound
          ? t("Sign-in and permissions are granted in chat when a task needs them.")
          : null,
        data.shared
          ? t("This shared agent acts with this Lark account for every member.")
          : null,
      ].filter((line): line is string => Boolean(line));
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <div className="ml-2 flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 text-xs text-muted-foreground" />
            }
          >
            <span
              className="size-1.5 shrink-0 rounded-full bg-emerald-500"
              aria-hidden="true"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo/lark.png"
              alt="Lark"
              className="size-4 shrink-0 rounded-[3px] object-contain"
            />
          </TooltipTrigger>
          <TooltipContent className="flex-col items-start gap-0.5">
            {lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </TooltipContent>
        </Tooltip>
      );
    }
    if (!canManage) {
      const note = askToConnect;
      return (
        <div
          className="ml-2 flex h-7 min-w-0 max-w-[260px] shrink items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/5 px-2.5 text-xs"
          title={note}
        >
          <ShieldAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 truncate">{note}</span>
        </div>
      );
    }
    // Disconnected + manageable: the whole chip IS the connect affordance —
    // one amber button, full context (title/description/error) in the tooltip.
    const busy =
      flow.phase === "starting" || flow.phase === "scanning" || flow.phase === "finalizing";
    const needsApp = data.stage === "config";
    const chipDescription = needsApp
      ? t(
          "Connecting takes one QR scan — it creates the agent's own Lark app. The agent then asks in chat for the sign-in and permissions its job needs.",
        )
      : t(
          "The app is connected. What's left — sign-in and permissions — is granted in chat, or with the button here.",
        );
    const tooltip = [
      t("Connect Lark for this agent"),
      chipDescription,
      flow.phase === "error" ? flow.message : null,
    ]
      .filter(Boolean)
      .join("\n");
    return (
      <>
        <Button
          size="sm"
          variant="outline"
          onClick={needsApp ? beginConnect : beginGrant}
          disabled={busy || !tenantId}
          title={tooltip}
          className="ml-2 h-7 max-w-[260px] shrink-0 gap-1.5 rounded-full border-amber-500/40 bg-amber-500/5 px-2.5 text-[11px] hover:bg-amber-500/10"
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin" />
          ) : flow.phase === "error" ? (
            <RotateCw className="size-3 text-amber-600 dark:text-amber-400" />
          ) : (
            <ShieldAlert className="size-3 text-amber-600 dark:text-amber-400" />
          )}
          {flow.phase === "error"
            ? t("Start over")
            : needsApp
              ? t("Connect Lark")
              : t("Grant Lark access")}
        </Button>
        <Dialog
          open={busy}
          onOpenChange={(open) => {
            if (!open) cancel();
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Connect Lark for this agent")}</DialogTitle>
              <DialogDescription>{chipDescription}</DialogDescription>
            </DialogHeader>
            <LarkFlowProgress flow={flow} />
          </DialogContent>
        </Dialog>
      </>
    );
  }

  if (!data.cliInstalled) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <p className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
          {t(
            "The Lark tool isn't installed in this agent computer yet. Install it from Settings → CLI, then come back to connect.",
          )}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() =>
            updateShellUrl(buildModuleUrl(workspaceSlug, "settings", "CLI tools"))
          }
        >
          {t("Open CLI settings")}
        </Button>
      </div>
    );
  }

  if (connected && flow.phase === "idle") {
    return (
      <div className="flex flex-wrap items-start gap-2 rounded-xl border bg-card p-3">
        <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <div className="min-w-0 flex-1 basis-48 text-xs">
          <p className="font-medium">{t("Lark connected")}</p>
          <p className="mt-0.5 text-muted-foreground">
            {data.app ? t("App: {app}", { app: data.app }) : null}
            {appBound
              ? ` ${t("Sign-in and permissions are granted in chat when a task needs them.")}`
              : null}
            {data.shared
              ? ` ${t("This shared agent acts with this Lark account for every member.")}`
              : null}
          </p>
          {disc.error ? (
            <p className="mt-1 text-rose-700 dark:text-rose-300">{disc.error}</p>
          ) : null}
        </div>
        {canManage ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void disconnect()}
            disabled={disc.busy || !tenantId}
            className="shrink-0 gap-1.5 text-muted-foreground"
          >
            {disc.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {appBound ? t("Disconnect app") : t("Disconnect")}
          </Button>
        ) : null}
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <p className="text-muted-foreground">
          {askToConnect}
        </p>
      </div>
    );
  }

  const needsApp = data.stage === "config";
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
      <div className="flex flex-wrap items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1 basis-48 text-xs">
          <p className="font-medium">{t("Connect Lark for this agent")}</p>
          <p className="mt-0.5 text-muted-foreground">
            {needsApp
              ? t(
                  "Connecting takes one QR scan — it creates the agent's own Lark app. The agent then asks in chat for the sign-in and permissions its job needs.",
                )
              : t(
                  "The app is connected. What's left — sign-in and permissions — is granted in chat, or with the button here.",
                )}
          </p>
          {flow.phase === "error" ? (
            <p className="mt-1 text-amber-700 dark:text-amber-300">{flow.message}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {flow.phase === "starting" || flow.phase === "scanning" ? (
            <Button size="sm" variant="outline" onClick={cancel}>
              {t("Cancel")}
            </Button>
          ) : flow.phase === "finalizing" ? null : (
            <Button size="sm" onClick={needsApp ? beginConnect : beginGrant} disabled={!tenantId}>
              {flow.phase === "error" ? (
                <RotateCw className="mr-1 size-3.5" />
              ) : null}
              {flow.phase === "error"
                ? t("Start over")
                : needsApp
                  ? t("Connect Lark")
                  : t("Grant Lark access")}
            </Button>
          )}
        </div>
      </div>
      {flow.phase === "starting" || flow.phase === "scanning" || flow.phase === "finalizing" ? (
        <div className="mt-3">
          <LarkFlowProgress flow={flow} />
        </div>
      ) : null}
    </div>
  );
}
