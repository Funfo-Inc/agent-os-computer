"use client";

import { Check, ChevronDown, ChevronRight, KeyRound, Loader2, Lock } from "lucide-react";
import * as React from "react";

import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { isPlainObject } from "@/components/chat/stream-parsers";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  credentialLabelName,
  credentialLabelSegment,
} from "@/lib/connections/browser-credential-key";
import { composeSigninSavedMessage } from "@/lib/connections/browser-signin-message";
import { signInSiteHost } from "@/lib/connections/browser-signin-sites";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Secure sign-in input card for the `browser_request_signin` tool.
 *
 * A browser agent that hits a login wall used to send the user away to its
 * Connections tab; this card brings the form to the thread instead. What's
 * typed here goes browser → control plane → the workspace runtime's encrypted
 * secret store (the exact write path of the Connections card) — it is never a
 * chat message, never reaches the model, and never lands in the thread or its
 * trace. The agent only ever learns "the sign-in named LABEL is saved", via a
 * plain confirmation turn sent through the composer
 * (`composeSigninSavedMessage` — the web bubble renders it back as a chip).
 *
 * Two-turn pattern like `ask_user`: the tool already ended the agent's turn,
 * and the saved-state source of truth is the `browser-credential` lane status
 * (does the label exist?), so an already-handled card renders collapsed after
 * reloads with no extra server record.
 *
 * Kept deliberately compact — four fields and a save button. The privacy
 * explainer lives behind a "how this works" toggle: the one-line promise on
 * the toggle row carries the essential fact, the paragraph the detail.
 */

type SigninRequestArgs = {
  label: string;
  site: string | null;
  reason: string | null;
};

function argsFromParameters(parameters: unknown): SigninRequestArgs | null {
  if (!isPlainObject(parameters)) return null;
  const label = typeof parameters.label === "string" ? parameters.label.trim() : "";
  if (!label) return null;
  return {
    label,
    site: typeof parameters.site === "string" && parameters.site.trim() ? parameters.site.trim() : null,
    reason:
      typeof parameters.reason === "string" && parameters.reason.trim()
        ? parameters.reason.trim()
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

/** Did the tool run and refuse (no chat surface / no agent identity)? */
function toolRefused(result?: string): boolean {
  const text = result?.trim();
  if (!text || !text.startsWith("{")) return false;
  try {
    return (JSON.parse(text) as { ok?: unknown }).ok === false;
  } catch {
    return false;
  }
}

type LaneCredential = {
  label: string;
  username: string | null;
  site: string | null;
};
type LaneStatus = {
  credentials?: LaneCredential[];
  canManage?: boolean;
};

export function CopilotBrowserSigninCard({
  parameters,
  result,
}: {
  parameters: unknown;
  result?: string;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const sendUserMessage = React.useContext(ChatComposerContext);

  const args = React.useMemo(() => argsFromParameters(parameters), [parameters]);
  const agentSlug = React.useMemo(() => agentSlugFromToolResult(result), [result]);
  const refused = React.useMemo(() => toolRefused(result), [result]);

  const { data: status, tenantId, refresh } = useRuntimeResource<LaneStatus | null>(
    settingsKeys.runtime(`connections:browser-credential:${agentSlug ?? "pending"}`),
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        if (!agentSlug) return null;
        const r = await apiFetch(
          `/api/admin/tenants/${id}/connections/browser-credential?agent=${encodeURIComponent(agentSlug)}`,
          { cache: "no-store", signal },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as LaneStatus;
      },
      [apiFetch, agentSlug],
    ),
  );

  const [label, setLabel] = React.useState("");
  const [site, setSite] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showDetails, setShowDetails] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [updating, setUpdating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [typeToContinue, setTypeToContinue] = React.useState(false);

  // Seed the form from the request once; the user can still edit both.
  React.useEffect(() => {
    if (!args) return;
    setLabel((prev) => (prev ? prev : args.label));
    if (args.site) setSite((prev) => (prev ? prev : args.site ?? ""));
  }, [args]);

  if (!args || refused) {
    // Args still streaming/malformed, or the tool itself refused (no chat
    // surface) and told the agent so — nothing to render either way.
    return null;
  }

  const siteHost = signInSiteHost(site);
  const credentials = status?.credentials ?? [];
  // Rows carry the name to show (a Japanese one decoded); compare by key segment.
  const labelSegment = credentialLabelSegment(label || args.label);
  const existing =
    (labelSegment && credentials.find((row) => credentialLabelSegment(row.label) === labelSegment)) || null;
  const canManage = status?.canManage !== false;
  // The lane status is the durable source of truth: once the label exists the
  // request is fulfilled, whether it was saved here, on the Connections tab,
  // or before this card ever rendered.
  const fulfilled = saved || (existing !== null && !updating);

  const save = async () => {
    if (!tenantId || !agentSlug || submitting) return;
    if (!label.trim() || !password) return;
    // The name the agent will pass to `browser_fill_secret`: what the save
    // path keys, read back (`ACME_LOGIN`, or a Japanese name as typed).
    const segment = credentialLabelSegment(label);
    if (!segment) {
      setError(t("The name needs at least one letter or number."));
      return;
    }
    const savedLabel = credentialLabelName(segment);
    setSubmitting(true);
    setError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/browser-credential`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          agentSlug,
          action: "save",
          label: label.trim(),
          value: password,
          ...(username.trim() ? { username: username.trim() } : {}),
          ...(site.trim() ? { site: site.trim() } : {}),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setError(body.error ? t(body.error) : t("Couldn't save the sign-in. Try again."));
        return;
      }
      // Never leave a live secret sitting in the DOM after the request.
      setPassword("");
      setSaved(true);
      setUpdating(false);
      await refresh();
      const message = composeSigninSavedMessage({
        label: savedLabel,
        username: username.trim() || null,
      });
      if (sendUserMessage) {
        await sendUserMessage(message);
      } else {
        setTypeToContinue(true);
      }
    } catch {
      setError(t("Couldn't save the sign-in. Try again."));
    } finally {
      setSubmitting(false);
      setPassword("");
    }
  };

  if (fulfilled) {
    const detail = [existing?.username ?? (saved ? username.trim() : ""), existing?.site ?? ""]
      .filter(Boolean)
      .join(" · ");
    return (
      <div
        data-tool-card="true"
        data-tool-name="browser_request_signin"
        data-tool-status="saved"
        className="agent-os-tool-row"
      >
        <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
          <Lock className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="agent-os-tool-row-name shrink-0 font-medium text-foreground/80">
            {t("Sign-in saved")}
          </span>
          <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
            {existing?.label ?? credentialLabelName(labelSegment)}
          </span>
          {detail ? (
            <span className="min-w-0 truncate text-[10.5px] text-muted-foreground/80">{detail}</span>
          ) : null}
          {typeToContinue ? (
            <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
              {t("Saved — send a message to continue.")}
            </span>
          ) : !saved && canManage ? (
            <button
              type="button"
              className="ml-auto shrink-0 text-[10px] text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => setUpdating(true)}
            >
              {t("Update")}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      data-tool-card="true"
      data-tool-name="browser_request_signin"
      data-tool-status="pending"
      className="my-2 max-w-md overflow-hidden rounded-xl border border-emerald-500/30 bg-emerald-50/40 shadow-sm dark:bg-emerald-500/5"
    >
      <div className="flex items-center gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-3 py-1.5">
        <KeyRound className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="shrink-0 text-xs font-medium text-emerald-900 dark:text-emerald-200">
          {t("The agent needs a sign-in")}
        </span>
        {args.site ? (
          <span className="min-w-0 truncate text-[10.5px] text-muted-foreground">{args.site}</span>
        ) : null}
      </div>
      <div className="space-y-2 px-3 py-2.5">
        {args.reason ? <p className="text-xs leading-5">{args.reason}</p> : null}
        {canManage ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={t("Name, e.g. the site")}
                autoComplete="off"
                className="h-8 bg-background/60 text-xs"
              />
              <Input
                value={site}
                onChange={(e) => setSite(e.target.value)}
                placeholder={t("Sign-in page URL")}
                autoComplete="off"
                className="h-8 bg-background/60 text-xs"
              />
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("Email or username")}
                autoComplete="off"
                className="h-8 bg-background/60 text-xs"
              />
              <Input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("Password")}
                type="password"
                autoComplete="new-password"
                className="h-8 bg-background/60 font-mono text-xs"
              />
            </div>
            {/* Saving allows the password on this site's host
                (browser-signin-sites.ts), so say which one, plainly: the
                agent filled the site in. */}
            <p className="text-[11px] leading-4 text-muted-foreground" data-testid="signin-allowed-site">
              {existing
                ? siteHost
                  ? t("Saving also allows {host}, beside the sites this sign-in already has.", { host: siteHost })
                  : t("The sites this sign-in already has stay allowed.")
                : siteHost
                  ? t("The agent will type this password only on {host}. Any other site asks you first.", {
                      host: siteHost,
                    })
                  : t("With no site, the agent asks you before typing this password on any site.")}
            </p>
            <button
              type="button"
              aria-expanded={showDetails}
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              onClick={() => setShowDetails((open) => !open)}
            >
              <Lock className="size-3 shrink-0" />
              {t("Stored encrypted — never enters this conversation")}
              <ChevronDown
                className={`size-3 shrink-0 transition-transform ${showDetails ? "rotate-180" : ""}`}
              />
            </button>
            {showDetails ? (
              <p className="border-l-2 border-emerald-500/20 pl-2 text-[11px] leading-4 text-muted-foreground">
                {t(
                  "What you enter here is saved encrypted on your agent computer and typed into the page by the agent without it ever seeing the value — nothing goes into this conversation. Never send a password as a chat message instead.",
                )}
              </p>
            ) : null}
            {error ? <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p> : null}
          </>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            {t("Sign-ins are private to this agent's owner — only they can see or manage them.")}
          </p>
        )}
      </div>
      {canManage ? (
        <div className="flex items-center gap-2 border-t border-emerald-500/15 bg-background/40 px-3 py-1.5">
          <Button
            size="sm"
            className="h-7 gap-1.5 text-xs"
            disabled={!tenantId || !agentSlug || submitting || !label.trim() || !password}
            onClick={() => void save()}
          >
            {submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            {submitting ? t("Saving…") : t("Save sign-in")}
          </Button>
          {!agentSlug ? (
            <span className="text-[11px] text-muted-foreground">{t("Preparing the card…")}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
