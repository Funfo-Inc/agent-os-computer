"use client";

import * as React from "react";
import { Loader2, Lock, Plus, Trash2 } from "lucide-react";

import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Saved website sign-ins for one agent's browser (`browser-credential` lane).
 *
 * This card exists so a password never has to be typed into the chat. Anything
 * said to an agent is kept in the thread and its trace, and is sent to the
 * model provider — a password handed over that way cannot be taken back. What
 * gets saved here goes straight to the workspace runtime's encrypted store; the
 * agent names a label and `browser_fill_secret` types the value into the page
 * without ever seeing it.
 *
 * Two shapes that differ from the sibling credential cards: this holds a LIST
 * (one entry per site, added over time), and an empty list is a perfectly
 * healthy state — plenty of browsing never meets a login wall — so the status
 * line counts what is saved instead of warning about what isn't.
 */

type Credential = {
  label: string;
  hint: string;
  updatedAt: string | null;
  username?: string | null;
  site?: string | null;
};

export type BrowserCredentialsPayload = {
  status: "active" | "disconnected";
  credentials: Credential[];
  error: string | null;
  canManage?: boolean;
  shared?: boolean;
  /** Non-owner view: rows redacted (sign-ins are private to the agent's owner). */
  restricted?: boolean;
  /** Saved-row count that survives the redaction, for the status line. */
  count?: number;
};

export function BrowserCredentialsCard({
  agentSlug,
  variant = "card",
}: {
  agentSlug: string;
  /** `row` = chrome-less body for a ConnectionsChecklist row. */
  variant?: "card" | "row";
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();

  const { data, tenantId, error, loading, refresh, setData } =
    useRuntimeResource<BrowserCredentialsPayload | null>(
      settingsKeys.runtime(`connections:browser-credential:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/browser-credential?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as BrowserCredentialsPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [label, setLabel] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [site, setSite] = React.useState("");
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const credentials = data?.credentials ?? [];
  const canManage = data?.canManage !== false;

  const post = async (body: Record<string, string>) => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/browser-credential`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agentSlug, ...body }),
        },
      );
      const payload = (await r.json().catch(() => ({}))) as
        | (BrowserCredentialsPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((payload as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(payload as BrowserCredentialsPayload);
      await refresh();
    } catch (err) {
      setOpError(t(err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  const onSave = async () => {
    if (!label.trim() || !value) return;
    await post({
      action: "save",
      label: label.trim(),
      value,
      ...(username.trim() ? { username: username.trim() } : {}),
      ...(site.trim() ? { site: site.trim() } : {}),
    });
    // Clear the secret field regardless of outcome — leaving a live password
    // sitting in a DOM input after the request is exactly the exposure this
    // card exists to avoid.
    setValue("");
    setLabel("");
    setUsername("");
    setSite("");
  };

  // A redacted (non-owner) payload carries only the count; keep the status
  // line honest without showing whose accounts they are.
  const savedCount = data?.restricted ? (data.count ?? 0) : credentials.length;
  const status: { tone: StatusTone; label: string } = savedCount
    ? {
        tone: "success",
        // Not "{n} sign-in(s)": English pluralization has no counterpart in ja
        // or zh, and a count-first phrasing reads naturally in all three.
        label: t("Saved sign-ins: {n}", { n: savedCount }),
      }
    : { tone: "muted", label: t("No sign-ins saved yet") };

  const intro = (
    <p className="text-xs leading-5 text-muted-foreground">
      {t(
        "Save a website password here and this agent can sign in without the password ever passing through the conversation. It is stored encrypted on your agent computer; the agent asks for it by name and types it straight into the page, never seeing the value and never recording it.",
      )}
    </p>
  );
  const chatWarning = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {t(
        "Never type a password into the chat instead. Everything said to an agent is kept in the conversation and its trace, and is sent to the model provider — that cannot be undone afterwards.",
      )}
    </p>
  );

  const list = credentials.length ? (
    <div className="space-y-1.5 rounded-lg border bg-muted/20 p-2">
      {credentials.map((credential) => (
        <div key={credential.label} className="flex items-center gap-2">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground/80">
            {credential.label}
          </code>
          <span className="truncate font-mono text-[10px] text-muted-foreground">
            {credential.username ? `${credential.username} · ` : ""}
            {credential.hint}
          </span>
          {canManage ? (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto size-6 shrink-0 p-0 text-muted-foreground"
              aria-label={t("Remove")}
              disabled={busy}
              onClick={() => void post({ action: "remove", label: credential.label })}
            >
              <Trash2 className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  ) : null;

  const form = canManage ? (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 @sm/agent:flex-row">
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("Name, e.g. the site")}
          autoComplete="off"
          className="h-8 text-xs @sm/agent:w-40"
        />
        <Input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={t("Email or username")}
          autoComplete="off"
          className="h-8 flex-1 text-xs"
        />
      </div>
      <div className="flex flex-col gap-2 @sm/agent:flex-row">
        <Input
          value={site}
          onChange={(e) => setSite(e.target.value)}
          placeholder={t("Sign-in page URL")}
          autoComplete="off"
          className="h-8 flex-1 text-xs"
        />
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t("Password")}
          type="password"
          autoComplete="new-password"
          className="h-8 flex-1 font-mono text-xs"
        />
      </div>
    </div>
  ) : null;

  const permissionNote = !canManage ? (
    <p className="text-[11px] text-muted-foreground">
      {t("Sign-ins are private to this agent's owner — only they can see or manage them.")}
    </p>
  ) : null;
  const errorText =
    error || opError ? (
      <p className="line-clamp-3 text-[11px] text-rose-700 dark:text-rose-300">{error ?? opError}</p>
    ) : null;
  const actions = canManage ? (
    <Button
      size="sm"
      onClick={() => void onSave()}
      disabled={busy || !tenantId || !label.trim() || !value}
      className="gap-1.5"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
      {busy ? t("Saving…") : t("Save sign-in")}
    </Button>
  ) : null;

  if (variant === "row") {
    return (
      <div className="max-w-prose space-y-3">
        {intro}
        {chatWarning}
        {list}
        {form}
        {permissionNote}
        {errorText}
        {actions}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          <Lock className="size-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">{t("Website sign-ins")}</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {t("Passwords this agent can type without seeing them")}
          </p>
        </div>
      </div>

      <div className="mt-3">{intro}</div>
      <div className="mt-1.5">{chatWarning}</div>
      {list ? <div className="mt-3">{list}</div> : null}
      {form ? <div className="mt-3">{form}</div> : null}
      {permissionNote ? <div className="mt-2">{permissionNote}</div> : null}
      {errorText ? <div className="mt-2">{errorText}</div> : null}

      <div className="mt-4 flex items-center justify-between gap-3">
        {loading && !data ? (
          <Skeleton className="h-4 w-24" />
        ) : (
          <StatusDot tone={status.tone} label={status.label} />
        )}
        {actions}
      </div>
    </div>
  );
}
