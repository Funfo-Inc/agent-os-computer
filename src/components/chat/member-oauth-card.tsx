"use client";

/**
 * Per-AGENT OAuth connection status (docs/plans/per-agent-auth.md) — rendered
 * on both chat surfaces that host an agent whose tools need a provider
 * connection:
 *
 *   - The agent hub ("start a conversation" page) — `variant="section"`, a
 *     full-width card among the hub's sections.
 *   - The live conversation thread — `variant="chip"`, a compact pill inside
 *     the composer's bottom row (between the add-menu "+" and the send
 *     button; see the `addMenuButton` slot in chat-conversation-detail.tsx).
 *
 * The credential belongs to the AGENT: the card addresses the connection by
 * `agentSlug`, and the status route answers with the agent's own row first,
 * falling back to the viewer's legacy per-member connection so pre-migration
 * links keep showing as connected. The route also reports `canManage` (may
 * the viewer connect/disconnect this agent — owners/admins any agent, members
 * their own) and `shared` (workspace-public agent ⇒ the connected account is
 * a declared service account acting for every member):
 *
 *   - canManage: the usual amber "connect" prompt / reconnect + disconnect.
 *   - !canManage while disconnected: an informational "ask an admin" note —
 *     no button that would only 403.
 *   - shared while connected: an explicit "acts as this account for everyone"
 *     sub-line so the service-account behavior is declared, not discovered.
 *
 * Which provider an agent needs is DERIVED FROM ITS TOOLS — the oauth-popup
 * lanes of the connection-lane registry (`src/lib/connections/lanes.ts`,
 * docs/plans/connection-lanes.md). Each provider is described by its lane's
 * `oauthCard` (popup message type, copy); the component itself is
 * provider-agnostic. All providers share the generic lane route
 * (`GET/POST/DELETE /api/admin/tenants/{id}/connections/<lane>?agent=<slug>`),
 * status payload (`{status, accountEmail, error, source, canManage, shared}`),
 * and popup postMessage contract — keep new providers on that shape.
 *
 * A lane may offer consent PRESETS (`oauthCard.presets` — github: read the
 * repositories you pick, work in the repositories you pick, full access). The
 * card shows a chooser only for the presets the status reports as
 * `availablePresets` (one registered app ⇒ no chooser), starts it on the
 * connection's current preset / the template default / the lane default
 * (`pickOauthPreset`), marks the template default "Recommended", and sends
 * the choice as `scope` in the connect POST. While connected, the preset's
 * badge sits under the account, and a GitHub App connection (`read`, `write`)
 * also lists the repositories it reaches — or, while it reaches none, a
 * "choose repositories" affordance that re-runs the connect (the callback
 * bounces to GitHub's repository picker).
 *
 * The `gws`, `google-ads` and `google-analytics` statuses also report the
 * agent computer's own Google app (`googleApp`,
 * src/lib/connections/google-own-app.ts). The Mac app carries no Google app of
 * ours, and Google Ads and Google Analytics have none anywhere, so until one
 * is saved the card shows `GoogleOwnAppSetup` (a guide and two fields for its
 * keys) in place of the connect button, or, to someone who may not add it,
 * who does. For Google Workspace in the cloud the app is a choice: an owner or
 * admin opens the same guide from a link under the connect button. Once an app
 * is saved the card names it and links to Settings → Keychain, where it is
 * replaced or removed, and once connected it names any API the app's Google
 * project still has turned off.
 *
 * NOTE the scope difference between the Google providers: GBP's connection
 * powers ALL the agent's Google tools, while freee's powers only
 * `freee_receipt_upload` (the data tools ride the workspace-level freee MCP
 * connection managed on the agent detail page) — the copy reflects that.
 */
import { ArrowRight, ChevronDown, ExternalLink, Loader2, MessageCircle, ShieldAlert } from "lucide-react";
import * as React from "react";

import { GoogleOwnAppSetup } from "@/components/chat/google-own-app-setup";
import { GoogleProjectField } from "@/components/chat/google-project-field";
import { SettingsSelect } from "@/components/settings/settings-page";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { MemberOAuthProvider } from "@/lib/agents/member-oauth";
import {
  AI_TRAINING_CHECKBOX,
  AI_TRAINING_NOTE,
  AI_TRAINING_QUESTION,
} from "@/lib/connections/ai-training-confirm";
import {
  GOOGLE_ADS_API,
  GOOGLE_ANALYTICS_APIS,
  googleLaneApis,
  googleAppLabel,
  googleApisForScopes,
  type GoogleOwnAppView,
} from "@/lib/connections/google-own-app";
import { googleCardErrorAsk, googleSetupAsk, offersGoogleSetupInChat } from "@/lib/connections/google-setup-chat";
import {
  CONNECTION_LANES,
  isOauthPopupLane,
  oauthCardCopyForScope,
  pickOauthPreset,
  type OauthCardPreset,
} from "@/lib/connections/lanes";
import { GWS_SCOPE_SETS, isGwsScopeSet } from "@/lib/connections/gws-scope";
import { useWorkspaceApi, useWorkspacePath, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { onOAuthPopupResult } from "@/lib/oauth/popup-result";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

type AgentConnectionStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  error: string | null;
  /** Which row answered: the agent's own connection or a legacy member row. */
  source?: "agent" | "member" | null;
  /** May the viewer connect/disconnect this agent? Absent (legacy) ⇒ true. */
  canManage?: boolean;
  /** Workspace-public agent — its connection acts for every member. */
  shared?: boolean;
  /** Consent presets the platform can serve (lanes with a chooser). */
  availablePresets?: string[];
  /** The preset this connection was made with. */
  preset?: string | null;
  /** The agent's template-declared preset — where the chooser starts. */
  defaultScope?: string | null;
  /**
   * A Google lane on an agent that runs on a personal ChatGPT plan: connecting
   * first confirms that model training is off (ai-training-confirm.ts).
   */
  aiTrainingConfirm?: boolean;
  /** Read-only GitHub: the repositories the connection reaches. */
  repositories?: string[];
  repositoryCount?: number | null;
  allRepositories?: boolean;
  /** Read-only GitHub: the token reaches no repository yet. */
  needsInstall?: boolean;
  /** Where the repository selection is edited (GitHub's installation settings). */
  manageUrl?: string | null;
  /**
   * When the connection stops working by itself (ISO) — lanes whose provider
   * issues no refresh token (LinkedIn: 60 days). Absent ⇒ it doesn't expire.
   */
  expiresAt?: string | null;
  /**
   * Google Workspace, Google Ads and Google Analytics: the agent computer's
   * own Google app (Workspace: always in the Mac app, a choice in the cloud;
   * Ads and Analytics: always).
   */
  googleApp?: GoogleOwnAppView;
  /**
   * Google Analytics & Search Console: which of its two permissions the person
   * kept ticked on Google's screen (null while not connected).
   */
  granted?: { analytics: boolean; searchConsole: boolean } | null;
};

/** Days left before an expiring connection needs a reconnect, for the amber nudge. */
const EXPIRY_WARNING_DAYS = 7;

function expiryInfo(expiresAt: string | null | undefined): { date: string; soon: boolean } | null {
  if (!expiresAt) return null;
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at)) return null;
  return {
    date: new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    soon: at - Date.now() <= EXPIRY_WARNING_DAYS * 86_400_000,
  };
}

/**
 * Card copy + popup contract per provider lives in the connection-lane
 * registry (`oauthCard` on each oauth-popup lane) — one place to extend when
 * a provider is added. This flattens the lane for the render code below.
 */
function providerDescriptor(provider: MemberOAuthProvider) {
  const lane = CONNECTION_LANES.filter(isOauthPopupLane).find((l) => l.id === provider);
  if (!lane) throw new Error(`unknown oauth-popup lane '${provider}'`);
  return { brand: lane.brand, logo: lane.logo, ...lane.oauthCard };
}

const EMPTY_PRESETS: readonly OauthCardPreset[] = [];

export function MemberOAuthConnectionCard({
  provider,
  agentSlug,
  variant = "section",
  surface = "page",
  onAskAgent,
}: {
  provider: MemberOAuthProvider;
  /** The agent whose connection this card manages. Absent ⇒ the viewer's legacy member connection. */
  agentSlug?: string | null;
  /** `row` = chrome-less body for a ConnectionsChecklist row (no banner/title). */
  variant?: "section" | "chip" | "row" | "reconnect";
  /**
   * The Google lanes, whose agent walks a person through making the agent
   * computer's Google app in chat, a long first-time setup (Google Ads with
   * the runtime's `google-ads-setup` skill, Google Analytics and Google
   * Workspace with `google-app-setup`).
   * `page` = the agent's page, which offers that chat; `chat` = under the
   * agent's own reply, a step of that walkthrough.
   */
  surface?: "page" | "chat";
  /** Sends a message into this chat (web chat only: a group card sends once). */
  onAskAgent?: ((message: string) => void) | null;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspacePath = useWorkspacePath();
  const workspaceSlug = useWorkspaceSlug();
  const d = providerDescriptor(provider);
  const agentQuery = agentSlug ? `?agent=${encodeURIComponent(agentSlug)}` : "";
  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, refresh, error: loadError } = useRuntimeResource<AgentConnectionStatus>(
    settingsKeys.runtime(`connections:${provider}:${agentSlug ?? "member"}`),
    async (id, signal) => {
      const r = await apiFetch(`/api/admin/tenants/${id}/connections/${provider}${agentQuery}`, {
        cache: "no-store",
        signal,
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      return (await r.json()) as AgentConnectionStatus;
    },
  );
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);
  // The person's explicit pick; null until they click a preset, so the card
  // keeps following the status (a reconnect starts on the current preset).
  const [appPick, setAppPick] = React.useState<{ key: string; clientId: string } | null>(null);
  const [managingApp, setManagingApp] = React.useState<string | null>(null);
  const appControlsId = React.useId();
  const [chosenPreset, setChosenPreset] = React.useState<string | null>(null);
  // Ticked on the card, or answered in the confirm dialog where there is no room.
  const [trainingOff, setTrainingOff] = React.useState(false);
  // The cloud: the person asked to set up the agent computer's own Google app.
  const [settingUpApp, setSettingUpApp] = React.useState(false);

  // The sign-in window reports back when it finishes so we can flip to the
  // connected state without a page reload: to this page as its opener (so the
  // popup is opened WITHOUT `noopener`/`noreferrer`, see onConnect), and on a
  // broadcast for a browser that gave it no opener (`popup-result.ts`).
  React.useEffect(
    () => onOAuthPopupResult(d.popupMessageType, () => void refresh()),
    [refresh, d.popupMessageType],
  );

  // Belt-and-suspenders: also refetch when the user returns to this tab. The
  // postMessage above only works when the consent finished in a popup THIS
  // page opened — it can't cover auth completed elsewhere (the in-chat QR
  // flow scanned on a phone, or a popup-blocked → new-tab navigation).
  React.useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  // Presets the lane declares AND the platform can serve — with one app
  // registered there is nothing to choose, and the chooser stays hidden.
  const available = data?.availablePresets;
  const offered = React.useMemo(
    () => (d.presets ?? EMPTY_PRESETS).filter((preset) => available?.includes(preset.id)),
    [d.presets, available],
  );

  // Stay quiet until the status is known — avoids flashing a "connect" prompt
  // at someone who already linked the account.
  if (!data) return variant === "reconnect" ? (
    <div className="space-y-2 text-sm">
      {loadError ? <>
        <p role="alert" className="text-rose-700 dark:text-rose-300">{loadError}</p>
        <Button variant="outline" className="min-h-11" onClick={() => void refresh()}>{t("Try again")}</Button>
      </> : <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" />{t("Loading…")}</p>}
    </div>
  ) : null;

  const ownApp = data.googleApp ?? null;
  const savedApps = ownApp?.apps ?? [];
  const appKey = JSON.stringify([tenantId, provider, agentSlug, ownApp?.connectedClientId]);
  const selectedApp = savedApps.find((app) => appPick?.key === appKey && app.clientId === appPick.clientId)
    ?? savedApps.find((app) => app.clientId === ownApp?.clientId);
  const selectedAppId = selectedApp?.clientId ?? ownApp?.clientId;
  const canManage = data.canManage !== false;
  const shared = data.shared === true;
  const selected =
    offered.find((preset) => preset.id === chosenPreset) ??
    pickOauthPreset(offered, data, d.defaultPreset);
  const connectedPreset = (d.presets ?? EMPTY_PRESETS).find((p) => p.id === data.preset) ?? null;
  // A template's narrower consent (gws `calendar-docs`) gets its own copy, so
  // the card never promises access the sign-in won't ask for.
  const copy = oauthCardCopyForScope(d, data.defaultScope, offered.length > 1);

  const confirmTraining = data.aiTrainingConfirm === true;

  // `keys`: the agent computer's own Google app, saved on the way to the
  // sign-in, under the name typed on the setup form when there is one.
  const onConnect = async (keys?: { clientId: string; clientSecret: string; name?: string }) => {
    if (!tenantId) return;
    // Before the reconnect popup opens: a dialog would leave it blank behind.
    if (confirmTraining && !trainingOff) {
      if (!window.confirm(`${t(AI_TRAINING_NOTE)}\n\n${t(AI_TRAINING_QUESTION)}`)) return;
      setTrainingOff(true);
    }
    // Open synchronously where the request takes long enough for a popup
    // blocker to discard a window opened after it: the inline recovery action,
    // and saving a Google app's keys, which are checked against Google first.
    const popup = variant === "reconnect" || keys ? window.open("about:blank", "_blank") : null;
    if (variant === "reconnect" && !popup) {
      setOpError(t("Allow pop-ups to reconnect, then try again."));
      return;
    }
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/${provider}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(agentSlug ? { agentSlug } : {}),
          ...(selected ? { scope: selected.id } : {}),
          ...(confirmTraining ? { aiTrainingOff: true } : {}),
          ...(!keys && selectedAppId ? { googleAppId: selectedAppId } : {}),
          ...(keys ? { clientId: keys.clientId, clientSecret: keys.clientSecret } : {}),
          ...(keys?.name ? { googleAppName: keys.name } : {}),
        }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      const { authUrl } = (await r.json()) as { authUrl: string };
      // Deliberately NO `noopener`/`noreferrer`: the OAuth callback page
      // notifies us via `window.opener.postMessage(...)`, which those flags
      // would sever (`noreferrer` implies `noopener`). The destination is our
      // own provider consent flow, so reverse-tabnabbing isn't a concern.
      if (popup) popup.location.href = authUrl;
      else window.open(authUrl, "_blank");
      // The app is saved now, whether or not the sign-in gets finished.
      if (keys) setSettingUpApp(false);
    } catch (err) {
      popup?.close();
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      // Keys that were checked and saved stay saved even when the sign-in
      // could not start, so show what the server has now.
      if (keys) void refresh();
    }
  };

  const onDisconnect = async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/${provider}${agentQuery}`,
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

  // The personal-plan note and its checkbox, above the connect button in the
  // section/row/reconnect variants (the chip asks with a dialog instead).
  const trainingConfirm =
    confirmTraining && canManage ? (
      <div className="space-y-1.5 rounded-xl border border-border bg-background/60 px-3 py-2 text-xs leading-5">
        <p className="text-muted-foreground">{t(AI_TRAINING_NOTE)}</p>
        <label className="flex min-h-8 cursor-pointer items-center gap-2 font-medium">
          <input
            type="checkbox"
            className="size-4 shrink-0"
            checked={trainingOff}
            disabled={busy}
            onChange={(event) => setTrainingOff(event.target.checked)}
          />
          {t(AI_TRAINING_CHECKBOX)}
        </label>
      </div>
    ) : null;

  // Chooser between the offered presets — rendered above the connect button
  // in the section/row variants (the chip is too small and takes the default).
  // One full-width row per preset, in the lane's order (github: narrowest
  // first), so a third option never wraps onto a line of its own. The
  // template's default is marked, so the person sees what this agent expects.
  const chooser =
    offered.length > 1 && selected ? (
      <div role="radiogroup" aria-label={t("Access level")} className="grid max-w-xl gap-2">
        {offered.map((preset) => {
          const active = preset.id === selected.id;
          const recommended = preset.id === data.defaultScope;
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setChosenPreset(preset.id)}
              disabled={busy}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs transition-colors",
                active
                  ? "border-foreground/40 bg-muted"
                  : "border-border hover:bg-muted/50 focus-visible:bg-muted/50",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-full border",
                  active ? "border-foreground" : "border-foreground/35",
                )}
              >
                {active ? <span className="size-1.5 rounded-full bg-foreground" /> : null}
              </span>
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-medium">
                  {t(preset.label)}
                  {recommended ? (
                    <span className="rounded-full border bg-background px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                      {t("Recommended")}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block leading-5 text-muted-foreground">
                  {t(preset.description)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    ) : null;
  // Under the connect button: what comes after it for the picked preset
  // (github's App presets: the repositories are chosen on GitHub's screen).
  const nextStepHint = selected?.nextStep ? (
    <p className="text-xs text-muted-foreground">{t(selected.nextStep)}</p>
  ) : null;

  // Under the connected account: which preset, and for a read-only GitHub
  // connection which repositories — or the nudge to pick some.
  const repositoriesLabel = data.allRepositories
    ? t("All repositories")
    : typeof data.repositoryCount === "number" && data.repositoryCount > 0
      ? data.repositoryCount === 1
        ? t("{count} repository", { count: 1 })
        : t("{count} repositories", { count: data.repositoryCount })
      : null;
  const expiry = data.status === "active" ? expiryInfo(data.expiresAt) : null;
  const expiryLabel = expiry
    ? expiry.soon
      ? t("Sign-in expires {date} — reconnect to keep this agent working.", { date: expiry.date })
      : t("Signed in until {date}.", { date: expiry.date })
    : null;
  const expiryLine = expiryLabel ? (
    <p
      className={cn(
        "mt-0.5 text-xs",
        expiry?.soon ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground",
      )}
    >
      {expiryLabel}
    </p>
  ) : null;
  const connectedDetails = connectedPreset ? (
    <div className="mt-1.5 space-y-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="rounded-full border px-2 py-0.5 text-[11px] font-medium">
          {t(connectedPreset.badge)}
        </span>
        {repositoriesLabel ? (
          <span
            className="text-muted-foreground"
            title={(data.repositories ?? []).join("\n") || undefined}
          >
            {repositoriesLabel}
          </span>
        ) : null}
        {data.manageUrl && canManage ? (
          <a
            href={data.manageUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:underline"
          >
            {t("Manage repositories on GitHub")}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {data.needsInstall ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-2.5 py-1.5">
          <ShieldAlert
            className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 basis-48 text-muted-foreground">
            {t(
              "No repositories selected yet. Choose them on GitHub to finish setting up this connection.",
            )}
          </span>
          {canManage ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void onConnect()}
              disabled={busy || !tenantId}
              className="h-7 gap-1.5 text-xs"
            >
              {busy ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <ExternalLink className="size-3" />
              )}
              {t("Choose repositories")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  ) : null;

  // The agent computer's own Google app: the only way in on a Mac, a choice
  // for the whole agent computer in the cloud. The card does the first setup;
  // a saved app is replaced or removed in Settings → Keychain.
  const ownAppOptional = ownApp?.optional === true;
  // The cloud (a return address to list) vs the Mac app.
  const ownAppInCloud = Boolean(ownApp?.callbackUrl);
  // The Mac gates on managing this agent's connection, as it always has (the
  // server still refuses a non-admin's keys). In the cloud the app is an
  // owner's or admin's to add: every agent on the computer signs in through
  // it (Google Workspace by choice, Google Ads always).
  const canSetUpApp = ownApp ? (ownAppInCloud ? ownApp.canChange : canManage) : false;
  const ownAppSetup =
    ownApp &&
    ownApp.clientId === null &&
    canSetUpApp &&
    (ownAppOptional ? settingUpApp : data.status !== "active" || settingUpApp) ? (
      <GoogleOwnAppSetup
        busy={busy}
        disabled={!tenantId}
        replacing={false}
        callbackUrl={ownApp.callbackUrl}
        purpose={ownApp.purpose}
        // In chat the agent walks the person through the earlier steps.
        compact={surface === "chat"}
        onSubmit={(keys) => void onConnect(keys)}
        onCancel={ownAppOptional || data.status === "active" ? () => setSettingUpApp(false) : undefined}
      />
    ) : null;
  // Google Ads in the cloud, with no app yet, for someone who may not add one:
  // the connect button would only be refused, so say who sets it up.
  const ownAppMissing =
    ownApp &&
    !ownAppOptional &&
    ownApp.clientId === null &&
    !canSetUpApp &&
    data.status !== "active" ? (
      <p className="max-w-prose text-xs leading-5 text-muted-foreground">
        {t(
          "This agent signs in through this agent computer's own Google Cloud project, which an agent computer owner or admin adds on this card first.",
        )}
      </p>
    ) : null;
  // Google Ads with no app saved yet, on a connection made with an older
  // client: a new sign-in has nothing to go through, so Reconnect opens the
  // guide instead of being refused.
  const needsAppFirst = Boolean(ownApp && !ownAppOptional && ownApp.clientId === null && canSetUpApp);
  const connectOrSetUp = () => {
    if (needsAppFirst) setSettingUpApp(true);
    else void onConnect();
  };
  // A Google lane with no app yet, on the agent's page, for someone who may
  // add one: the agent walks them through it in chat, one step at a time.
  // Opens the agent's chat with the ask typed in (the person presses send).
  // Google Workspace in the cloud signs in without an app of the agent
  // computer's own, so there the offer waits until the person opens the guide.
  const walkthroughAsk = ownApp ? googleSetupAsk(ownApp.purpose, t) : null;
  const guidedSetup =
    agentSlug &&
    walkthroughAsk &&
    offersGoogleSetupInChat({
      surface,
      hasAgent: Boolean(agentSlug),
      needsAppFirst,
      chosenGuideOpen: Boolean(ownAppOptional && ownAppSetup),
    }) ? (
      <div className="flex max-w-prose flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
        <p className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
          {t(
            "Your agent can guide you through setting up a Google Cloud project. Return here to enter its credentials.",
          )}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            const params = new URLSearchParams({ agent: agentSlug, q: walkthroughAsk });
            updateShellUrl(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params}`);
          }}
        >
          <MessageCircle className="size-3.5" />
          {t("Set it up in chat")}
        </Button>
      </div>
    ) : null;
  // A save or sign-in the card refused: the agent can't see the card, so in
  // web chat one press hands it the error (no secrets in it) to explain.
  const opErrorText = opError ? (
    <div className="space-y-1.5">
      <p className="text-[11px] text-rose-700 dark:text-rose-300">{opError}</p>
      {surface === "chat" && onAskAgent && ownApp ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 text-[11px]"
          onClick={() => onAskAgent(googleCardErrorAsk(ownApp.purpose, opError, t))}
        >
          <MessageCircle className="size-3.5" />
          {t("Ask the agent about this")}
        </Button>
      ) : null}
    </div>
  ) : null;
  const linkClass = "underline underline-offset-2 hover:text-foreground";
  const multipleApps = savedApps.length > 1;
  // What a project is called: its name, or its project number while it has
  // none, never its client id. A project this agent is still connected through
  // but that is no longer saved is known by its client id alone.
  const appLabel = (clientId: string) =>
    googleAppLabel(savedApps.find((app) => app.clientId === clientId) ?? { clientId, name: clientId }, savedApps, t);
  const appPickerId = `${appControlsId}-picker`;
  const appPicker = multipleApps && canManage ? (
    <SettingsSelect
      id={appPickerId}
      label={selectedApp ? `${t("Google Cloud project")} · ${appLabel(selectedApp.clientId)}` : t("Google Cloud project")}
      value={selectedAppId ?? ""}
      options={savedApps.map((app) => ({ value: app.clientId, label: appLabel(app.clientId) }))}
      onValueChange={(clientId) => setAppPick({ key: appKey, clientId })}
      disabled={busy}
      closeOnClick
      className="h-9 @md/agent:w-full @md/agent:min-w-0"
    />
  ) : null;
  // One box of the sign-in form (google-project-field.tsx); the composer's
  // chip keeps only the label over the picker.
  const appField = (
    <GoogleProjectField
      name={selectedApp?.name ?? selectedAppId ?? ""}
      clientId={selectedAppId ?? ""}
      picker={appPicker}
      pickerId={appPickerId}
      manageHref={variant === "chip" ? null : workspacePath("/settings/keychain?item=google-app")}
      chip={variant === "chip"}
    />
  );
  const ownAppLine = selectedAppId ? (
    <div className="space-y-1.5">
      {appField}
      {data.status === "active" && ownApp?.connectedClientId && selectedAppId !== ownApp.connectedClientId ? (
        <p className="text-xs text-muted-foreground">{t("Currently connected through {app}.", {
          app: appLabel(ownApp.connectedClientId),
        })}</p>
      ) : null}
    </div>
  ) : null;
  // The cloud, while the agent computer has no app of its own: the way to one.
  const ownAppOffer =
    ownAppOptional && ownApp && ownApp.clientId === null && canSetUpApp && !settingUpApp ? (
      <p className="max-w-prose text-[11px] leading-4 text-muted-foreground">
        {t("Signs in through Agent OS's Google Cloud project.")}{" "}
        <button type="button" onClick={() => setSettingUpApp(true)} disabled={busy} className={linkClass}>
          {t("Use this agent computer's own Google Cloud project instead")}
        </button>
      </p>
    ) : null;
  // Google Analytics & Search Console: a permission left unticked on Google's
  // screen. The agent can still read the other one.
  const missingPart =
    data.status === "active" && data.granted
      ? !data.granted.searchConsole
        ? t("Search Console was left unticked on Google's screen, so the agent can't read it.")
        : !data.granted.analytics
          ? t("Google Analytics was left unticked on Google's screen, so the agent can't read it.")
          : null
      : null;
  const partialGrantNote = missingPart ? (
    <div className="max-w-prose space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/5 px-2.5 py-1.5 text-xs leading-5">
      <p>{missingPart}</p>
      <p className="text-muted-foreground">{t("Reconnect and keep both permissions ticked.")}</p>
    </div>
  ) : null;
  const apisOffBox =
    data.status === "active" && ownApp && ownApp.apisOff.length > 0 ? (
      <div className="max-w-prose space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/5 px-2.5 py-1.5 text-xs leading-5">
        <p>
          {t("Your Google project still has these turned off, so the agent can't use them yet: {apis}.", {
            apis: ownApp.apisOff.map((api) => api.name).join(", "),
          })}
        </p>
        <p className="text-muted-foreground">
          {ownApp.enableUrl ? (
            <>
              <a
                href={ownApp.enableUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-foreground underline underline-offset-2"
              >
                {t("Turn them on in Google Cloud")}
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>{" "}
            </>
          ) : null}
          {t("This note goes away a minute or two after you do.")}
        </p>
      </div>
    ) : null;
  // Google Ads, or Google Analytics & Search Console, with an app already
  // saved and no connection yet: the app is often one made for another Google
  // agent, whose project never turned this lane's APIs on, and Google says so
  // only after the sign-in (`apisOffBox`). So the card asks first
  // (2026-12-04: Ana's card went straight to the sign-in).
  const workspaceScopes = GWS_SCOPE_SETS[isGwsScopeSet(data.defaultScope) ? data.defaultScope : "workspace"];
  const laneApis = ownApp?.purpose === "ads" ? googleLaneApis([GOOGLE_ADS_API], selectedAppId)
    : ownApp?.purpose === "analytics" ? googleLaneApis(GOOGLE_ANALYTICS_APIS, selectedAppId)
    : provider === "gws" && multipleApps ? googleLaneApis(googleApisForScopes(workspaceScopes), selectedAppId) : ownApp?.laneApis;
  const laneApisStep =
    (data.status !== "active" || selectedAppId !== ownApp?.connectedClientId) && laneApis ? (
      <div className="grid justify-items-start gap-1 rounded-lg bg-muted/50 px-3 py-2.5 text-xs leading-5">
        <p className="font-medium">{t("Before you sign in, turn on these APIs in this project")}</p>
        <p className="text-muted-foreground">{laneApis.names.join(" · ")}</p>
        <a href={laneApis.enableUrl} target="_blank" rel="noreferrer"
          className="mt-0.5 inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground/75">
          {t("Open Google Cloud")}<ExternalLink className="size-3" aria-hidden="true" />
        </a>
      </div>
    ) : null;
  const apisOffNote =
    partialGrantNote && apisOffBox ? (
      <div className="space-y-1.5">
        {partialGrantNote}
        {apisOffBox}
      </div>
    ) : (
      (partialGrantNote ?? apisOffBox)
    );

  if (ownApp && selectedAppId && (variant === "section" || variant === "row")) {
    const active = data.status === "active";
    const expanded = managingApp === appKey;
    const connectedAppName = ownApp.connectedClientId ? appLabel(ownApp.connectedClientId) : null;
    const title = provider === "google-analytics" ? t("Google Analytics & Search Console") : t(d.brand);
    // Said where it matters: beside the button that opens Google's screen.
    const signInHint = provider === "google-analytics" ? t("On Google's screen, keep both permissions selected.") : null;
    const description = provider === "google-analytics"
      ? t("Read reports and search performance.")
      : provider === "google-ads"
        ? t("Read campaign reports and make changes you approve in chat.")
        : t(copy.description);
    return (
      <section
        aria-label={title}
        className={cn("@container flex min-w-0 flex-col gap-3", variant === "section" && "rounded-xl border bg-card p-4")}
      >
        <div className="flex items-start gap-3">
          {variant === "section" && d.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={d.logo} alt="" className="size-7 shrink-0 object-contain" />
          ) : null}
          <div className="min-w-0 flex-1">
            {variant === "section" ? <h2 className="text-sm font-semibold leading-7">{title}</h2> : null}
            {active && variant === "row" ? (
              connectedAppName && <p className="wrap-anywhere text-xs text-muted-foreground">{t("Google Cloud project")} · {connectedAppName}</p>
            ) : !active ? (
              <p className="max-w-prose text-xs leading-5 text-muted-foreground">
                {data.status === "error" ? t(copy.reconnectDescription) : description}
              </p>
            ) : null}
          </div>
          {active && canManage ? (
            <Button size="sm" variant="ghost" aria-expanded={expanded} aria-controls={appControlsId}
              onClick={() => setManagingApp(expanded ? null : appKey)}>
              {t("Manage")}
              <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
            </Button>
          ) : null}
        </div>
        {active && variant === "section" ? (
          <dl className="grid gap-x-6 gap-y-2 @sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">{t("Google account")}</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 text-sm font-medium">
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
                <span className="sr-only">{t("Connected")} </span>
                <span className="wrap-anywhere">{data.accountEmail || t(d.connectedLabel)}</span>
              </dd>
            </div>
            {connectedAppName ? (
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t("Google Cloud project")}</dt>
                <dd className="mt-0.5 wrap-anywhere text-sm font-medium">{connectedAppName}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {active && shared ? <p className="text-xs text-muted-foreground">{t("This shared agent acts with this account for every member.")}</p> : null}
        {apisOffNote}
        {expiryLine}
        {canManage ? (
          <div id={appControlsId} hidden={active && !expanded} className="space-y-3 border-t pt-3">
            {active ? <p className="text-xs leading-5 text-muted-foreground">{t(copy.connectedDescription)}</p> : null}
            {chooser}
            {trainingConfirm}
            <div className="grid w-full min-w-0 gap-3">
              {/* Fills the card: one column, and on a wide card the app and
                  its APIs side by side, so nothing stops short of the edge. */}
              <div className="grid min-w-0 items-start gap-3 @2xl:grid-cols-2">
                {appField}
                {laneApisStep}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <Button size="sm" variant={active ? "outline" : "secondary"} disabled={busy || !tenantId}
                  onClick={connectOrSetUp}
                  className={cn("h-9", !active && "bg-foreground text-background hover:bg-foreground/85")}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  {active || data.status === "error" ? t("Reconnect") : t("Sign in with Google")}
                  {busy ? null : <ArrowRight aria-hidden="true" className="size-3.5" />}
                </Button>
                {active ? (
                  <Button size="sm" variant="ghost" disabled={busy || !tenantId} onClick={() => void onDisconnect()}
                    className="h-9 text-muted-foreground">{t("Disconnect")}</Button>
                ) : null}
                {signInHint ? <p className="text-xs text-muted-foreground">{signInHint}</p> : null}
              </div>
            </div>
          </div>
        ) : !active ? (
          <p className="text-xs text-muted-foreground">{t("This agent isn't connected yet. Ask an agent computer owner or admin to connect it.")}</p>
        ) : null}
        {opErrorText}
      </section>
    );
  }

  if (variant === "reconnect") {
    return (
      <div className="space-y-2">
        {trainingConfirm}
        {ownAppLine}
        {ownAppSetup ? null : laneApisStep}
        {ownAppSetup ? (
          ownAppSetup
        ) : canManage ? (
          <Button variant="outline" className="min-h-11 gap-2" disabled={busy || !tenantId} onClick={connectOrSetUp}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ExternalLink className="size-4" />}
            {t(d.reconnectLabel)}
          </Button>
        ) : <p className="text-sm text-muted-foreground">{t("Ask an agent computer owner or admin to reconnect this account.")}</p>}
        {opError ? <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{opError}</p> : null}
      </div>
    );
  }

  if (data.status === "active") {
    const email = (data.accountEmail ?? "").trim();
    // Checklist row body: the row header already shows the identity + green
    // state, so the body is just the context line and the manage actions.
    if (variant === "row") {
      return (
        <div className="space-y-3">
          <p className="max-w-prose text-xs leading-5 text-muted-foreground">
            {t(copy.connectedDescription)}
          </p>
          {apisOffNote}
          {ownAppOffer}
          {guidedSetup}
          {ownAppSetup}
          {connectedDetails}
          {expiryLine}
          {shared ? (
            <p className="text-xs text-muted-foreground">
              {t("This shared agent acts with this account for every member.")}
            </p>
          ) : null}
          {opErrorText}
          {/* The Google app guide brings its own sign-in button. */}
          {canManage && !ownAppSetup ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={connectOrSetUp}
                disabled={busy || !tenantId}
                className="gap-1.5"
              >
                {busy ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="size-3.5" />
                )}
                {t(d.reconnectLabel)}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void onDisconnect()}
                disabled={busy || !tenantId}
                className="text-muted-foreground"
              >
                {t("Disconnect")}
              </Button>
            </div>
          ) : null}
        </div>
      );
    }
    // The connected ACCOUNT is the headline — members care about "which
    // account is this agent acting as", not the generic connected label. The
    // green dot carries the "connected" signal; the label is only the fallback
    // when the callback couldn't resolve an email.
    if (variant === "chip") {
      // Compact pill living inside the composer's bottom row — just the status
      // dot + brand. The connected account and long-form context (connected
      // label, preset, shared-account note, op errors) live in the hover
      // tooltip (a real Tooltip, not `title` — the composer re-renders on
      // every keystroke, which keeps resetting the native tooltip's hover
      // timer). Manage actions (reconnect / disconnect) stay on the agent hub
      // card.
      const lines = [
        t(d.connectedLabel),
        email,
        connectedPreset
          ? [t(connectedPreset.badge), repositoriesLabel].filter(Boolean).join(" · ")
          : null,
        data.needsInstall
          ? t(
              "No repositories selected yet. Choose them on GitHub to finish setting up this connection.",
            )
          : null,
        shared ? t("This shared agent acts with this account for every member.") : null,
        expiryLabel,
        opError,
      ].filter((line): line is string => Boolean(line));
      return (
        <Tooltip>
          <TooltipTrigger
            render={
              <div className="ml-2 flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 text-xs text-muted-foreground" />
            }
          >
            <span
              className={
                opError || data.needsInstall || expiry?.soon
                  ? "size-1.5 shrink-0 rounded-full bg-amber-500"
                  : "size-1.5 shrink-0 rounded-full bg-emerald-500"
              }
              aria-hidden="true"
            />
            {d.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={d.logo}
                alt={t(d.brand)}
                className="size-4 shrink-0 rounded-[3px] object-contain"
              />
            ) : (
              <span className="shrink-0 text-muted-foreground/70">{t(d.brand)}</span>
            )}
          </TooltipTrigger>
          <TooltipContent className="flex-col items-start gap-0.5">
            {lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </TooltipContent>
        </Tooltip>
      );
    }
    return (
      // `flex-wrap` + a real basis on the text column: on wide surfaces (the
      // agent hub) everything sits on one row; in narrow hosts (the chat
      // panel's Connections tab) the buttons wrap to their own row instead of
      // crushing the text to a character per line.
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card px-4 py-3">
        <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="truncate text-sm font-medium" title={email || undefined}>
            {email || t(d.connectedLabel)}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t(copy.connectedDescription)}</p>
          {apisOffNote ? <div className="mt-1.5">{apisOffNote}</div> : null}
          {ownAppOffer ? <div className="mt-1">{ownAppOffer}</div> : null}
          {ownAppSetup ? <div className="mt-2.5">{ownAppSetup}</div> : null}
          {connectedDetails}
          {expiryLine}
          {shared ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("This shared agent acts with this account for every member.")}
            </p>
          ) : null}
          {opError ? (
            <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300">{opError}</p>
          ) : null}
        </div>
        {canManage && !ownAppSetup ? (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={connectOrSetUp}
              disabled={busy || !tenantId}
              className="shrink-0 gap-1.5"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ExternalLink className="size-3.5" />
              )}
              {t(d.reconnectLabel)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void onDisconnect()}
              disabled={busy || !tenantId}
              className="shrink-0 text-muted-foreground"
            >
              {t("Disconnect")}
            </Button>
          </div>
        ) : null}
      </section>
    );
  }

  const needsReconnect = data.status === "error";

  // The viewer can't fix a missing/broken connection — say who can instead of
  // rendering a button that would only 403.
  if (!canManage) {
    const note = t("This agent isn't connected yet. Ask an agent computer owner or admin to connect it.");
    if (variant === "row") {
      return <p className="max-w-prose text-xs leading-5 text-muted-foreground">{note}</p>;
    }
    if (variant === "chip") {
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
    return (
      <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 px-4 py-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-medium">{t(d.title)}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
          </div>
        </div>
      </section>
    );
  }

  if (variant === "row") {
    return (
      <div className="space-y-3">
        <p className="max-w-prose text-xs leading-5 text-muted-foreground">
          {needsReconnect ? t(copy.reconnectDescription) : t(copy.description)}
        </p>
        {chooser}
        {trainingConfirm}
        {opErrorText}
        {guidedSetup}
        {ownAppSetup ?? ownAppMissing ?? (
          <>
            <Button
              size="sm"
              onClick={() => void onConnect()}
              disabled={busy || !tenantId}
              className="gap-1.5"
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ExternalLink className="size-3.5" />
              )}
              {needsReconnect ? t(d.reconnectLabel) : t(d.connectLabel)}
            </Button>
            {nextStepHint}
            {ownAppOffer}
          </>
        )}
      </div>
    );
  }

  if (variant === "chip") {
    // Disconnected + manageable: the whole chip IS the connect affordance —
    // one amber button, full context (title/description/error) in the tooltip.
    const tooltip = [t(d.title), needsReconnect ? t(copy.reconnectDescription) : t(copy.description), opError]
      .filter(Boolean)
      .join("\n");
    return (
      <div className="flex min-w-0 items-end gap-1">
        {appPicker ? appField : null}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void onConnect()}
          disabled={busy || !tenantId}
          title={tooltip}
          className="ml-2 h-7 max-w-[260px] shrink-0 gap-1.5 rounded-full border-amber-500/40 bg-amber-500/5 px-2.5 text-[11px] hover:bg-amber-500/10"
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <ShieldAlert className="size-3 text-amber-600 dark:text-amber-400" />
          )}
          {needsReconnect ? t(d.reconnectLabel) : t(d.connectLabel)}
        </Button>
      </div>
    );
  }

  return (
    <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 px-4 py-3">
      {/* Same wrap treatment as the connected card — see the note there. */}
      <div className="flex flex-wrap items-start gap-3">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-sm font-medium">{t(d.title)}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {needsReconnect ? t(copy.reconnectDescription) : t(copy.description)}
          </p>
          {chooser ? <div className="mt-2.5">{chooser}</div> : null}
          {nextStepHint ? <div className="mt-1.5">{nextStepHint}</div> : null}
          {trainingConfirm ? <div className="mt-2.5">{trainingConfirm}</div> : null}
          {opError ? (
            <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300">{opError}</p>
          ) : null}
          {ownAppSetup ? <div className="mt-2.5">{ownAppSetup}</div> : null}
          {ownAppMissing ? <div className="mt-1.5">{ownAppMissing}</div> : null}
          {!ownAppSetup && ownAppOffer ? <div className="mt-1.5">{ownAppOffer}</div> : null}
        </div>
        {ownAppSetup || ownAppMissing ? null : (
          <Button
            size="sm"
            onClick={() => void onConnect()}
            disabled={busy || !tenantId}
            className="shrink-0 gap-1.5"
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ExternalLink className="size-3.5" />
            )}
            {needsReconnect ? t(d.reconnectLabel) : t(d.connectLabel)}
          </Button>
        )}
      </div>
    </section>
  );
}
