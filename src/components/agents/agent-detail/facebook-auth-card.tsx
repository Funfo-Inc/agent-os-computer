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
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent Facebook connection card (Connections tab / agent hub / in-chat
 * card): the credential-paste lane for a Facebook Page, through a Meta app the
 * customer owns. They paste the App ID, the App Secret and a token from the
 * Graph API Explorer; connect swaps the token for a Page token that doesn't
 * expire (src/lib/connections/facebook-auth.ts). A token that manages several
 * Pages comes back with the list, and the person picks the Page here.
 *
 * Making the Meta app is the agent's job to explain, one step per message in
 * chat (the runtime's `facebook-setup` skill), so the card's own steps stay
 * folded away. On the agent's page the card offers to start that chat; in a
 * chat it is the walkthrough's last step, and in web chat a failed connect
 * can be handed to the agent, which can't see the card's error otherwise.
 */

export type FacebookPageChoice = { id: string; name: string; category: string | null };

export type FacebookAuthStatusPayload = {
  status: "active" | "disconnected";
  source: "agent" | null;
  keyHint: string | null;
  pageId: string | null;
  pageName: string | null;
  /** Whether the token may read and answer comments; null when unknown. */
  commentsAccess: boolean | null;
  /** Whether the token may change the Page's info, cover and profile picture; null when unknown. */
  settingsAccess: boolean | null;
  updatedAt: string | null;
  error: string | null;
  /** Only on a connect whose token manages several Pages. */
  pages?: FacebookPageChoice[];
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

type Field = "appId" | "appSecret" | "userToken";
const EMPTY: Record<Field, string> = { appId: "", appSecret: "", userToken: "" };

export function FacebookAuthConnectCard({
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
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, error, loading, refresh, setData } =
    useRuntimeResource<FacebookAuthStatusPayload | null>(
      settingsKeys.runtime(`connections:facebook:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/facebook?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as FacebookAuthStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [keys, setKeys] = React.useState<Record<Field, string>>(EMPTY);
  const [pages, setPages] = React.useState<FacebookPageChoice[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const connected = data?.status === "active";
  const canManage = data?.canManage !== false;
  const canSubmit = (Object.keys(keys) as Field[]).every((field) => keys[field].trim());
  const setField = (field: Field) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setPages(null);
    setKeys((current) => ({ ...current, [field]: event.target.value }));
  };

  const onConnect = async (pageId: string | null) => {
    if (!tenantId || !canSubmit) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/facebook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentSlug,
          appId: keys.appId.trim(),
          appSecret: keys.appSecret.trim(),
          userToken: keys.userToken.trim(),
          ...(pageId ? { pageId } : {}),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as FacebookAuthStatusPayload & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      if (Array.isArray(body.pages) && body.pages.length > 0) {
        // Several Pages: keep the pasted values for the second connect.
        setPages(body.pages);
        return;
      }
      setData(body);
      setKeys(EMPTY);
      setPages(null);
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
        `/api/admin/tenants/${tenantId}/connections/facebook?agent=${encodeURIComponent(agentSlug)}`,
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
        label: data?.pageName ? t("Posting on {page}", { page: data.pageName }) : t("Connected to Facebook"),
      }
    : { tone: "warning", label: t("Not connected — this agent can't post on Facebook yet") };

  // The agent's chat, with the ask typed in (the person presses send).
  const openGuidedSetup = () => {
    const params = new URLSearchParams({
      agent: agentSlug,
      q: t("Please walk me through connecting our Facebook Page, one step at a time."),
    });
    updateShellUrl(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params}`);
  };
  const guidedSetup =
    surface === "page" && !connected && canManage ? (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
        <p className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
          {t(
            "New to Meta apps? The agent walks you through making one in chat, one step at a time, and this card is the last step.",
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
          "This agent posts on a Facebook Page through your own Meta app, never by driving facebook.com in a browser. Facebook gives apps no way to post to a personal profile or a group, so posts appear as the Page. Meta doesn't charge for this.",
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
              "Sign in at developers.facebook.com with a Facebook account that has full control of the Page, and press Create app. Choose the use case \"Manage everything on your Page\".",
            )}
          </li>
          <li>
            {t(
              "In App settings → Basic, add a Privacy Policy URL (your website's privacy page is fine) and save. Then switch the app from Development to Live — until then, only you can see what the agent posts.",
            )}
          </li>
          <li>
            {t(
              "Open the Graph API Explorer (developers.facebook.com/tools/explorer), pick your app under Meta App, and add the permissions pages_show_list, pages_read_engagement and pages_manage_posts — plus pages_read_user_content and pages_manage_engagement if the agent should answer comments, and pages_manage_metadata if it should update the Page's info and pictures. If the Explorer doesn't grant one, add it to the app's use case first (Use cases → Customize).",
            )}
          </li>
          <li>
            {t(
              "Press Generate Access Token, allow it and tick the Page in Facebook's dialog. Paste that token below with the App ID and App Secret (App settings → Basic), never into a chat message. Agent OS swaps it for a Page token that doesn't expire.",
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
            "The app's keys and the Page token are stored encrypted on this agent computer, for this agent alone. The agent follows your instructions for posts, replies and deletions. Removing the connection here stops this agent; to cut it off at Facebook, remove the app under Settings → Apps and websites, or delete it at developers.facebook.com.",
          )
        : t(
            "Each agent connects its own Page — agents never share one, and there is no agent computer-wide Facebook connection.",
          )}
    </p>
  );
  const connectedInfo =
    connected && data?.pageName ? (
      <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Page")}: <span className="text-foreground/80">{data.pageName}</span>
        </p>
        {data.commentsAccess !== null ? (
          <p className="text-muted-foreground">
            {data.commentsAccess
              ? t("Comments: on — this agent can read the Page's comments and answer them.")
              : t("Comments: off — to turn them on, add pages_read_user_content and pages_manage_engagement in the Graph API Explorer, generate a new token, and connect again.")}
          </p>
        ) : null}
        {data.settingsAccess !== null ? (
          <p className="text-muted-foreground">
            {data.settingsAccess
              ? t("Page settings: on — this agent can change the Page's description, contact details, hours, cover and profile picture.")
              : t("Page settings: off — to turn them on, add pages_manage_metadata in the Graph API Explorer, generate a new token, and connect again.")}
          </p>
        ) : null}
      </div>
    ) : null;
  const inputClass = "h-8 font-mono text-xs";
  const form = canManage ? (
    <div className="grid gap-2 sm:grid-cols-2">
      <Input
        value={keys.appId}
        onChange={setField("appId")}
        placeholder={t("App ID")}
        autoComplete="off"
        spellCheck={false}
        inputMode="numeric"
        className={inputClass}
      />
      <Input
        value={keys.appSecret}
        onChange={setField("appSecret")}
        placeholder={t("App Secret")}
        type="password"
        autoComplete="off"
        className={inputClass}
      />
      <Input
        value={keys.userToken}
        onChange={setField("userToken")}
        placeholder={connected ? t("New access token") : t("Access token from the Graph API Explorer")}
        type="password"
        autoComplete="off"
        className={`${inputClass} sm:col-span-2`}
      />
    </div>
  ) : null;
  const pagePicker =
    pages && canManage ? (
      <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
        <p className="text-xs text-muted-foreground">
          {t("This token manages several Pages. Choose the one this agent posts on:")}
        </p>
        <div className="flex flex-wrap gap-2">
          {pages.map((page) => (
            <Button
              key={page.id}
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void onConnect(page.id)}
              className="h-auto max-w-full flex-col items-start gap-0 py-1.5 text-left"
            >
              <span className="max-w-full truncate text-xs font-medium">{page.name}</span>
              {page.category ? (
                <span className="max-w-full truncate text-[10px] text-muted-foreground">{page.category}</span>
              ) : null}
            </Button>
          ))}
        </div>
      </div>
    ) : null;
  const permissionNote = !canManage ? (
    <p className="text-[11px] text-muted-foreground">
      {data?.ownerOnly
        ? t("Only the agent's owner can connect this agent.")
        : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
    </p>
  ) : null;
  // A connect Facebook refused: the agent can't see the card, so in web chat
  // one press hands it the error (no secrets in it) to explain the fix.
  const askAboutError =
    opError && onAskAgent && surface === "chat" ? (
      <Button
        size="sm"
        variant="outline"
        className="h-7 gap-1.5 text-[11px]"
        onClick={() => onAskAgent(t("The Facebook card says: {error} What should I do?", { error: opError }))}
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
  const connectAction =
    canManage && !pages ? (
      <Button
        size="sm"
        onClick={() => void onConnect(null)}
        disabled={busy || !tenantId || !canSubmit}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
        {busy ? t("Checking with Facebook…") : connected ? t("Replace connection") : t("Connect Facebook")}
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
        {pagePicker}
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
          <img src="/logo/facebook.svg" alt="" className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">Facebook</h3>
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
      {pagePicker ? <div className="mt-3">{pagePicker}</div> : null}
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
