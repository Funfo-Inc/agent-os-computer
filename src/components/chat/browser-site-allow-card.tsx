"use client";

import { Check, ChevronRight, Loader2, ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import * as React from "react";

import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { credentialLabelSegment } from "@/lib/connections/browser-credential-key";
import { signInSiteHost } from "@/lib/connections/browser-signin-sites";
import {
  composeSiteAllowMessage,
  siteApprovalFromToolOutput,
} from "@/lib/connections/browser-site-allow";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * "Allow this sign-in on a new site?" — the card a `browser_fill_secret`
 * call draws when the agent computer refused to type a saved password on a
 * page whose host isn't on the sign-in's allowed sites
 * (docs/security/shared-key-approval.md, "Website sign-ins: allowed sites").
 *
 * Everything shown comes from the tool's result, which the agent computer
 * writes from its store and its browser, never the model: which sign-in
 * (name and username, never the password), the site it was saved for, and
 * the host asking now. Only the agent's owner sees Allow / Don't allow; anyone
 * else is told the owner has to allow it. Allow goes through the owner-only
 * route (`/keychain/sites`), which has the agent computer add the host.
 *
 * Two turns, like `ask_user`: the tool already ended the agent's turn, and
 * the answer goes back as the person's next message
 * (`composeSiteAllowMessage`). The transcript is virtualized, so this card
 * remounts as it scrolls; its answered state comes from data: the sign-in's
 * list (is the host on it?) and the transcript (`SiteApprovalTailContext`:
 * did a message follow?).
 */

/**
 * The request id of the site approval the thread is still waiting on
 * (`openTailSiteApprovalId`), provided by `ChatConversationDetail`. `null`:
 * none is open; `undefined` (the default): no transcript here, so a card
 * relies on the sign-in's list and its own state.
 */
export const SiteApprovalTailContext = React.createContext<string | null | undefined>(undefined);

type LaneCredential = { label: string; sites?: string[] };
type LaneStatus = { credentials?: LaneCredential[]; canManage?: boolean };

export function CopilotSiteAllowCard({ result }: { result?: string }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const sendUserMessage = React.useContext(ChatComposerContext);
  const tailRequestId = React.useContext(SiteApprovalTailContext);
  const request = React.useMemo(() => siteApprovalFromToolOutput(result), [result]);
  const agentSlug = request?.agentSlug ?? null;

  const { data: status, tenantId, loading, refresh } = useRuntimeResource<LaneStatus | null>(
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

  const [answer, setAnswer] = React.useState<"allowed" | "refused" | null>(null);
  const [submitting, setSubmitting] = React.useState<"allow" | "refuse" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [typeToContinue, setTypeToContinue] = React.useState(false);

  if (!request) return null;

  const segment = credentialLabelSegment(request.label);
  const credential = status?.credentials?.find((row) => credentialLabelSegment(row.label) === segment) ?? null;
  // The owner's list is the durable answer: on it means allowed, wherever
  // that happened (this card, another tab, Settings → Keychain).
  const onList = credential?.sites?.includes(request.host) ?? false;
  // Buttons only once the status says this is the owner: a non-owner gets
  // `canManage: false`, or a 404 if the agent isn't shared with them. While it
  // loads, neither the buttons nor the "only the owner" note shows.
  const canManage = status?.canManage === true;
  const checking = loading && !status;
  // A message followed this card in the transcript: it was answered.
  const settledInTranscript = tailRequestId !== undefined && tailRequestId !== request.requestId;
  const savedHost = signInSiteHost(request.savedSite);

  const send = async (allowed: boolean) => {
    const message = composeSiteAllowMessage({ allowed, label: request.label, host: request.host });
    if (sendUserMessage) await sendUserMessage(message);
    else setTypeToContinue(true);
  };

  const allow = async () => {
    if (!tenantId || submitting) return;
    setSubmitting("allow");
    setError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/keychain/sites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          agentSlug: request.agentSlug,
          label: request.label,
          action: "allow",
          site: request.host,
        }),
      });
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setError(body.error ? t(body.error) : t("Couldn't allow the site. Try again."));
        return;
      }
      setAnswer("allowed");
      await refresh();
      await send(true);
    } catch {
      setError(t("Couldn't allow the site. Try again."));
    } finally {
      setSubmitting(null);
    }
  };

  const refuse = async () => {
    if (submitting) return;
    setSubmitting("refuse");
    try {
      setAnswer("refused");
      await send(false);
    } finally {
      setSubmitting(null);
    }
  };

  const allowed = onList || answer === "allowed";
  if (allowed || answer === "refused" || settledInTranscript) {
    const Icon = allowed ? ShieldCheck : canManage ? ShieldX : ShieldAlert;
    return (
      <div
        data-tool-card="true"
        data-tool-name="browser_fill_secret"
        data-tool-status={allowed ? "allowed" : "not-allowed"}
        className="agent-os-tool-row"
      >
        <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
          <Icon
            className={
              allowed
                ? "size-3 shrink-0 text-emerald-600 dark:text-emerald-400"
                : "size-3 shrink-0 text-muted-foreground"
            }
          />
          <span className="agent-os-tool-row-name shrink-0 font-medium text-foreground/80">
            {allowed
              ? t("Sign-in allowed on {host}", { host: request.host })
              : canManage
                ? t("Sign-in not allowed on {host}", { host: request.host })
                : t("Sign-in asked for {host}", { host: request.host })}
          </span>
          <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{request.label}</span>
          {typeToContinue ? (
            <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
              {t("Send a message to continue.")}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      data-tool-card="true"
      data-tool-name="browser_fill_secret"
      data-tool-status="pending"
      className="my-2 max-w-md overflow-hidden rounded-xl border border-amber-500/40 bg-amber-50/40 shadow-sm dark:bg-amber-500/5"
    >
      <div className="flex items-center gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5">
        <ShieldAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="text-xs font-medium text-amber-900 dark:text-amber-200">
          {t("Allow this sign-in on a new site?")}
        </span>
      </div>
      <div className="space-y-2 px-3 py-2.5">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11.5px] leading-5">
          <dt className="text-muted-foreground">{t("Sign-in")}</dt>
          <dd className="min-w-0 truncate">
            <span className="font-mono">{request.label}</span>
            {request.username ? (
              <span className="text-muted-foreground"> · {request.username}</span>
            ) : null}
          </dd>
          <dt className="text-muted-foreground">{t("Saved for")}</dt>
          <dd className="min-w-0 truncate font-mono" title={request.savedSite ?? undefined}>
            {savedHost ?? request.savedSite ?? t("No site")}
          </dd>
          <dt className="text-muted-foreground">{t("Asking now")}</dt>
          <dd className="min-w-0 break-all font-mono font-semibold text-foreground">{request.host}</dd>
        </dl>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {checking ? (
            <Loader2 className="size-3 animate-spin" />
          ) : canManage
            ? t(
                "Nothing was typed. Allow it only if {host} is where you sign in to this account: the agent will type the password there from now on.",
                { host: request.host },
              )
            : t(
                "Nothing was typed. Only the agent's owner can allow a new site for this sign-in, here or in Settings → Keychain.",
              )}
        </p>
        {error ? <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p> : null}
      </div>
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-500/20 bg-background/40 px-3 py-1.5">
          <Button
            size="sm"
            className="h-7 gap-1.5 text-xs"
            disabled={!tenantId || submitting !== null}
            onClick={() => void allow()}
          >
            {submitting === "allow" ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            {t("Allow on {host}", { host: request.host })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            disabled={submitting !== null}
            onClick={() => void refuse()}
          >
            {t("Don't allow")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
