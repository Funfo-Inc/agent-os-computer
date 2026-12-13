"use client";

import * as React from "react";
import { ChevronRight, KeyRound, Loader2, MessageCircle, Trash2 } from "lucide-react";

import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent Instagram connection card (Connections tab / agent hub / in-chat
 * card): the credential-paste lane for an Instagram professional account,
 * through a Meta app the customer owns, on the Instagram Login route. They
 * paste ONE token, from the App Dashboard's Generate token; connect checks it
 * and the agent computer renews it while the agent is used
 * (src/lib/connections/instagram-auth.ts).
 *
 * Making the Meta app is the agent's job to explain, one step per message in
 * chat (the runtime's `instagram-setup` skill), so the card's own steps stay
 * folded away. On the agent's page the card offers to start that chat; in a
 * chat it is the walkthrough's token step, and in web chat a failed connect
 * can be handed to the agent, which can't see the card's error otherwise.
 */

export type InstagramAuthStatusPayload = {
  status: "active" | "disconnected";
  source: "agent" | null;
  /** "@username". */
  keyHint: string | null;
  userId: string | null;
  username: string | null;
  accountType: "BUSINESS" | "MEDIA_CREATOR" | null;
  /** Whether the token may read and answer comments; null when unknown. */
  commentsAccess: boolean | null;
  /** Whether the token may read and answer direct messages; null when unknown. */
  messagesAccess: boolean | null;
  /** When the token was stored or last renewed. */
  renewedAt: string | null;
  /** When the token runs out unless the agent computer renews it first. */
  expiresAt: string | null;
  updatedAt: string | null;
  error: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

export function InstagramAuthConnectCard({
  agentSlug,
  variant = "card",
  surface = "page",
  onAskAgent,
}: {
  agentSlug: string;
  /** `row` = chrome-less body for a ConnectionsChecklist row (no header/status dot). */
  variant?: "card" | "row";
  /**
   * `chat` = under the agent's own reply, where the agent walks the person
   * through the setup; `page` = the agent's page, which offers that chat.
   */
  surface?: "page" | "chat";
  /** Sends a message into this chat (web chat only: a group card sends once). */
  onAskAgent?: ((message: string) => void) | null;
}) {
  const { locale, t } = useLocale();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, error, loading, refresh, setData } =
    useRuntimeResource<InstagramAuthStatusPayload | null>(
      settingsKeys.runtime(`connections:instagram:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/instagram?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as InstagramAuthStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const connected = data?.status === "active";
  const canManage = data?.canManage !== false;
  const canSubmit = Boolean(token.trim());

  const onConnect = async () => {
    if (!tenantId || !canSubmit) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/instagram`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, accessToken: token.trim() }),
      });
      const body = (await r.json().catch(() => ({}))) as InstagramAuthStatusPayload & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setData(body);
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
        `/api/admin/tenants/${tenantId}/connections/instagram?agent=${encodeURIComponent(agentSlug)}`,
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

  const account = data?.keyHint?.trim() || (data?.username ? `@${data.username}` : null);
  const status: { tone: StatusTone; label: string } = connected
    ? {
        tone: "success",
        label: account ? t("Posting as {account}", { account }) : t("Connected to Instagram"),
      }
    : { tone: "warning", label: t("Not connected — this agent can't post on Instagram yet") };

  // The agent's chat, with the ask typed in (the person presses send).
  const openGuidedSetup = () => {
    const params = new URLSearchParams({
      agent: agentSlug,
      q: t("Please walk me through connecting our Instagram account, one step at a time."),
    });
    updateShellUrl(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params}`);
  };
  const guidedSetup =
    surface === "page" && !connected && canManage ? (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
        <p className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
          {t(
            "New to Meta apps? The agent walks you through making one in chat, one step at a time, and shows this card when it's time for the token.",
          )}
        </p>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={openGuidedSetup}>
          <MessageCircle className="size-3.5" />
          {t("Set it up in chat")}
        </Button>
      </div>
    ) : null;
  const intro = (
    <div className="space-y-2.5">
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          "This agent posts on an Instagram professional account through your own Meta app, never by driving instagram.com in a browser. It reads comments and direct messages and drafts answers; nothing is sent until you approve it in chat. Meta doesn't charge for this.",
        )}
      </p>
      {guidedSetup}
      <details className="group text-[11px] leading-4 text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-foreground/70 hover:text-foreground [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" />
          {t("Setup steps")}
        </summary>
        <ol className="mt-1.5 list-decimal space-y-1 pl-4">
          <li>
            {t(
              "Make the Instagram account a public professional account if it isn't one yet: in the Instagram app, Settings → Account type and tools → Switch to professional account (Business or Creator, free).",
            )}
          </li>
          <li>
            {t(
              "Sign in at developers.facebook.com, press Create app and choose the Instagram use case. A Meta app you already made for Facebook can take this use case too.",
            )}
          </li>
          <li>
            {t(
              "In the use case, open API setup with Instagram business login and check that the permissions include instagram_business_basic, instagram_business_content_publish, instagram_business_manage_comments and instagram_business_manage_messages.",
            )}
          </li>
          <li>
            {t(
              "For direct messages, in the Instagram app: Settings → Messages and story replies → Message controls → Connected tools → turn on Allow access to messages.",
            )}
          </li>
          <li>
            {t(
              "Under Generate access tokens, add your Instagram account and sign in, then press Generate token. Paste the token below, never into a chat message.",
            )}
          </li>
          <li>
            {t(
              "In App settings → Basic, add a Privacy Policy URL (your website's privacy page is fine) and publish the app, so everyone sees what the agent posts and answers.",
            )}
          </li>
        </ol>
      </details>
    </div>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {connected
        ? t(
            "The token is stored encrypted on this agent computer, for this agent alone. The agent posts on your instructions and sends replies and messages only after you approve them. Removing the connection here stops this agent; to cut it off at Instagram, remove the app from the account's Apps and websites settings, or delete it at developers.facebook.com.",
          )
        : t(
            "Each agent connects its own Instagram account — agents never share one, and there is no agent computer-wide Instagram connection.",
          )}
    </p>
  );
  const expiresOn = data?.expiresAt
    ? new Date(data.expiresAt).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" })
    : null;
  const connectedInfo =
    connected && account ? (
      <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Account")}: <span className="text-foreground/80">{account}</span>
          {data?.accountType ? (
            <span>
              {" · "}
              {data.accountType === "BUSINESS" ? t("Business account") : t("Creator account")}
            </span>
          ) : null}
        </p>
        <p className="text-muted-foreground">
          {data?.commentsAccess === true
            ? t("Comments: on — this agent can read comments and draft answers for you to approve.")
            : data?.commentsAccess === false
              ? t("Comments: off — to turn them on, add instagram_business_manage_comments to the app's Instagram permissions, generate a new token, and connect again.")
              : t("Comments: not checked yet — none of the account's recent posts had a comment to try.")}
        </p>
        <p className="text-muted-foreground">
          {data?.messagesAccess === true
            ? t("Messages: on — this agent can read direct messages and draft answers for you to approve.")
            : data?.messagesAccess === false
              ? t("Messages: off — in the Instagram app, turn on Allow access to messages (Settings → Messages and story replies → Message controls → Connected tools), check that instagram_business_manage_messages is among the app's permissions, then generate a new token and connect again.")
              : t("Messages: not checked yet.")}
        </p>
        {expiresOn ? (
          <p className="text-muted-foreground">
            {t(
              "The token renews itself while the agent uses Instagram. Unused, it runs out on {date}; then generate a new one and paste it here.",
              { date: expiresOn },
            )}
          </p>
        ) : null}
      </div>
    ) : null;
  const form = canManage ? (
    <Input
      value={token}
      onChange={(event) => setToken(event.target.value)}
      placeholder={connected ? t("New access token") : t("Access token from Generate token")}
      type="password"
      autoComplete="off"
      className="h-8 font-mono text-xs"
    />
  ) : null;
  const permissionNote = !canManage ? (
    <p className="text-[11px] text-muted-foreground">
      {data?.ownerOnly
        ? t("Only the agent's owner can connect this agent.")
        : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
    </p>
  ) : null;
  // A connect Instagram refused: the agent can't see the card, so in web chat
  // one press hands it the error (no secrets in it) to explain the fix.
  const askAboutError =
    opError && onAskAgent && surface === "chat" ? (
      <Button
        size="sm"
        variant="outline"
        className="h-7 gap-1.5 text-[11px]"
        onClick={() => onAskAgent(t("The Instagram card says: {error} What should I do?", { error: opError }))}
      >
        <MessageCircle className="size-3.5" />
        {t("Ask the agent about this")}
      </Button>
    ) : null;
  const errorText =
    error || opError ? (
      <div className="space-y-1.5">
        <p className="line-clamp-4 text-[11px] text-rose-700 dark:text-rose-300">{error ?? opError}</p>
        {askAboutError}
      </div>
    ) : null;
  const connectAction = canManage ? (
    <Button size="sm" onClick={() => void onConnect()} disabled={busy || !tenantId || !canSubmit} className="gap-1.5">
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
      {busy ? t("Checking with Instagram…") : connected ? t("Replace connection") : t("Connect Instagram")}
    </Button>
  ) : null;
  const removeAction =
    connected && canManage ? (
      <Button
        size="sm"
        variant="destructive"
        onClick={() => void onDisconnect()}
        disabled={busy}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("Remove connection")}
      </Button>
    ) : null;
  const actions =
    connectAction || removeAction ? (
      <div className="flex items-center gap-2">
        {connectAction}
        {removeAction}
      </div>
    ) : null;

  if (variant === "row") {
    return (
      <div className="max-w-prose space-y-3">
        {intro}
        {scopeNote}
        {connectedInfo}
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/instagram.svg" alt="" className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">Instagram</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Your own Meta app")}</p>
        </div>
      </div>

      <div className="mt-3">{intro}</div>
      <div className="mt-1.5">{scopeNote}</div>
      {connectedInfo ? <div className="mt-3">{connectedInfo}</div> : null}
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
