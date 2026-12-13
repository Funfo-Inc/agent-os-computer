"use client";

import * as React from "react";
import { KeyRound, Loader2, Trash2 } from "lucide-react";

import { CliSignInPanel } from "@/components/connect/cli-sign-in-panel";
import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import type { ComputerSignInAction, ComputerSignInView } from "@/lib/connections/computer-sign-in-view";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent Claude Code connect card (Connections tab / agent hub) — the
 * credential-PASTE sibling of the funfo POS card. The user runs the official
 * `claude setup-token` on their own computer (needs a Claude Pro/Max
 * subscription), approves in the browser, and pastes the printed token here.
 * It is stored encrypted per agent and only ever consumed by the `claude`
 * CLI this agent drives — no OAuth dance runs on our side (Anthropic only
 * honors subscription tokens used by the genuine Claude Code client, so
 * there is no server-side verification probe either; a bad token surfaces
 * on the agent's next run).
 *
 * In the Mac app the route answers `mode: "signin"` and the card shows Claude
 * Code's own sign-in instead, made on the Mac's agent computer and kept only
 * there (`cli-sign-in-panel.tsx`). Nothing is pasted and nothing is stored by us.
 *
 * A message can instead run on the agent computer's Anthropic API key from
 * Settings → Keychain, with API key turned on in the model picker beside Send
 * (apps/mastra-runtime/src/claude-api-turn.ts). That is no connection of this
 * agent's, so the status stays the plan's; the card only says whether the key
 * is there for this agent and points at the switch (`apiKey`).
 */

export type ClaudeCodeStatusPayload = {
  /** Null in the Mac app when the agent computer is asleep or did not answer: not known. */
  status: "disconnected" | "active" | "error" | null;
  tokenHint: string | null;
  error: string | null;
  connectedAt: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
  /** `signin`: Claude Code's own sign-in on the agent computer, not a pasted token. */
  mode?: "signin" | "token";
  signIn?: ComputerSignInView | null;
  asleep?: boolean;
  signInError?: string | null;
  /** The agent computer's Anthropic key, for the API key switch. Null when not known. */
  apiKey?: { usable: boolean; keySet: boolean; approved: boolean; keyValid?: boolean } | null;
};

export function ClaudeCodeConnectCard({
  agentSlug,
  variant = "card",
}: {
  agentSlug: string;
  /** `row` = chrome-less body for a ConnectionsChecklist row (no header/status dot). */
  variant?: "card" | "row";
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, error, loading, refresh, setData } =
    useRuntimeResource<ClaudeCodeStatusPayload | null>(
      settingsKeys.runtime(`connections:claude-code:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/claude-code?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as ClaudeCodeStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const connected = data?.status === "active";
  const canManage = data?.canManage !== false;
  const signInMode = data?.mode === "signin";
  const [signInBusy, setSignInBusy] = React.useState<ComputerSignInAction | null>(null);

  // While Claude Code waits for the person, ask what it has printed since.
  const signInRunning = signInMode && data?.signIn?.session?.state === "running";
  React.useEffect(() => {
    if (!signInRunning) return;
    const timer = setInterval(() => void refresh(), 2_000);
    return () => clearInterval(timer);
  }, [signInRunning, refresh]);

  /** One step of Claude Code's own sign-in on the agent computer. */
  const onSignInAction = async (action: ComputerSignInAction, text?: string): Promise<boolean> => {
    if (!tenantId) return false;
    setSignInBusy(action);
    setOpError(null);
    try {
      const base = `/api/admin/tenants/${tenantId}/connections/claude-code`;
      const r =
        action === "signout"
          ? await apiFetch(`${base}?agent=${encodeURIComponent(agentSlug)}`, { method: "DELETE" })
          : await apiFetch(base, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ agentSlug, action, ...(action === "input" ? { text } : {}) }),
            });
      const body = (await r.json().catch(() => ({}))) as ClaudeCodeStatusPayload & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      if (action === "signout") await refresh();
      else setData(body);
      return true;
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSignInBusy(null);
    }
  };

  const onConnect = async () => {
    if (!tenantId || !token.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/claude-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, token: token.trim() }),
      });
      const body = (await r.json().catch(() => ({}))) as
        | (ClaudeCodeStatusPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(body as ClaudeCodeStatusPayload);
      setToken("");
      await refresh();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onDisconnect = async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/claude-code?agent=${encodeURIComponent(agentSlug)}`,
        { method: "DELETE" },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      await refresh();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const status: { tone: StatusTone; label: string } = connected
    ? {
        tone: "success",
        label: data?.tokenHint ? t("Connected") + ` · ${data.tokenHint}` : t("Connected"),
      }
    : data?.status === "error"
      ? {
          tone: "warning",
          label: data.error ? t("Needs reconnect") + ` · ${data.error}` : t("Needs reconnect"),
        }
      : signInMode && data?.status == null
        ? // The agent computer is asleep or did not answer: not known, not "no".
          { tone: "muted", label: t("Not checked") }
        : { tone: "muted", label: t("Not connected") };

  // Until the route has said which way this agent computer connects, show
  // neither form: the Mac app must never offer the token box.
  const modeKnown = data !== null;
  const showForm = modeKnown && canManage && !connected;

  // Shared blocks — composed by the standalone card AND the checklist-row
  // variant (which drops the header/status-dot chrome; the row carries them).
  const intro = (
    <p className="text-xs leading-5 text-muted-foreground">
      {t(
        "This agent codes with the Claude Code CLI on your Claude subscription (Pro or Max). On your own computer, run `claude setup-token` in a terminal, approve in the browser, then paste the token it prints here — never in chat.",
      )}
    </p>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {t(
        "The token is stored encrypted, scoped to this agent only, and used solely by its Claude Code CLI. Disconnect any time to remove it.",
      )}
    </p>
  );
  // The API key switch, once the agent computer has said where its
  // Anthropic key stands for this agent: ready, held back, not a key, or not there.
  const keyNoteText = !data?.apiKey
    ? null
    : data.apiKey.usable
      ? t(
          "To run on this agent computer's Anthropic API key from Settings → Providers instead, turn on API key in the model picker beside Send. Those messages are billed to that key.",
        )
      : data.apiKey.keySet && !data.apiKey.approved
        ? t(
            "To run on this agent computer's Anthropic API key with API key in the model picker, an owner or admin first approves this agent for it in Settings → Providers.",
          )
        : data.apiKey.keySet && data.apiKey.keyValid === false
          ? t(
              "What Settings → Providers holds as the Anthropic API key isn't one: Anthropic API keys start with sk-ant-. An owner or admin replaces it there before API key in the model picker can work.",
            )
          : !data.apiKey.keySet
            ? t(
                "To run on an Anthropic API key instead of a Claude plan, an owner or admin adds one in Settings → Providers. Then turn on API key in the model picker beside Send.",
              )
            : null;
  const keyNote = keyNoteText ? (
    <p data-testid="claude-code-api-key-note" className="text-[11px] leading-4 text-muted-foreground">
      {keyNoteText}
    </p>
  ) : null;
  const connectedInfo =
    connected && data?.tokenHint ? (
      <div className="rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Token")}: <span className="font-mono text-foreground/80">{data.tokenHint}</span>
        </p>
      </div>
    ) : null;
  const form = showForm ? (
    <Input
      value={token}
      onChange={(e) => setToken(e.target.value)}
      placeholder={t("Paste the token from `claude setup-token`")}
      type="password"
      autoComplete="off"
      className="h-8 font-mono text-xs"
    />
  ) : null;
  const permissionNote =
    !canManage && !connected ? (
      <p className="text-[11px] text-muted-foreground">
        {data?.ownerOnly
          ? t("Only the agent's owner can connect this agent.")
          : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
      </p>
    ) : null;
  const errorText =
    error || opError ? (
      <p className="line-clamp-3 text-[11px] text-rose-700 dark:text-rose-300">
        {error ?? opError}
      </p>
    ) : null;
  const action =
    connected && canManage ? (
      <Button
        size="sm"
        variant="destructive"
        onClick={() => void onDisconnect()}
        disabled={busy}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("Disconnect")}
      </Button>
    ) : showForm ? (
      <Button
        size="sm"
        onClick={() => void onConnect()}
        disabled={busy || !tenantId || !token.trim()}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
        {busy ? t("Connecting…") : t("Connect")}
      </Button>
    ) : null;

  const signInPanel = signInMode ? (
    <CliSignInPanel
      tool="Claude Code"
      vendor="Anthropic"
      status={data}
      busy={signInBusy}
      error={error ?? opError}
      onAction={onSignInAction}
      intro={t(
        "This agent codes with Claude Code on this agent computer, on your own Claude plan (Pro or Max). Sign in once here; you never paste a token.",
      )}
    />
  ) : null;

  if (!modeKnown && !error) {
    return variant === "row" ? (
      <Skeleton className="h-20 w-full max-w-prose" />
    ) : (
      <div className="flex h-full flex-col rounded-xl border bg-card p-4">
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (variant === "row") {
    if (signInPanel) {
      return keyNote ? (
        <div className="max-w-prose space-y-3">
          {signInPanel}
          {keyNote}
        </div>
      ) : (
        signInPanel
      );
    }
    return (
      <div className="max-w-prose space-y-3">
        {intro}
        {scopeNote}
        {connectedInfo}
        {form}
        {permissionNote}
        {keyNote}
        {errorText}
        {action ? <div className="flex items-center">{action}</div> : null}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          <KeyRound className="size-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">Claude Code</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Claude subscription")}</p>
        </div>
      </div>

      {signInPanel ? (
        <>
          <div className="mt-3">{signInPanel}</div>
          {keyNote ? <div className="mt-2">{keyNote}</div> : null}
          <div className="mt-4">
            {loading && !data ? (
              <Skeleton className="h-4 w-24" />
            ) : (
              <StatusDot tone={status.tone} label={status.label} />
            )}
          </div>
        </>
      ) : (
        <>
          <div className="mt-3">{intro}</div>
          <div className="mt-1.5">{scopeNote}</div>
          {connectedInfo ? <div className="mt-3">{connectedInfo}</div> : null}
          {form ? <div className="mt-3">{form}</div> : null}
          {permissionNote ? <div className="mt-2">{permissionNote}</div> : null}
          {keyNote ? <div className="mt-2">{keyNote}</div> : null}
          {errorText ? <div className="mt-2">{errorText}</div> : null}

          <div className="mt-4 flex items-center justify-between gap-3">
            {loading && !data ? (
              <Skeleton className="h-4 w-24" />
            ) : (
              <StatusDot tone={status.tone} label={status.label} />
            )}
            {action}
          </div>
        </>
      )}
    </div>
  );
}
