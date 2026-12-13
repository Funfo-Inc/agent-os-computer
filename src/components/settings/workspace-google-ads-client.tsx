"use client";

import { Check, ExternalLink, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { parseGoogleAdsClient } from "@/lib/connections/google-ads-client-parse";
import { useT } from "@/lib/i18n";

import { useActiveWorkspace } from "./use-active-workspace";

/**
 * The workspace's Google Cloud OAuth client for Google Ads — the second
 * Integrations item of Settings → Keychain, next to the workspace Slack token.
 *
 * Google Ads API access belongs to a Google Cloud project: its consent screen,
 * its access level, its daily quota. Google's developer policy asks each
 * advertiser or agency to use its own, so a workspace registers its project's
 * OAuth client here and every "Connect Google Ads" in the workspace runs under
 * it (src/lib/serverless/google-ads-client.ts). The secret is verified against
 * Google before it is stored and never shown again; the client id is not
 * secret and is displayed so an admin can recognise which project is wired.
 *
 * Split hook/detail like the Slack item: `useGoogleAdsClient` loads status
 * once in the page (the list row shows Set / Not set),
 * `GoogleAdsClientDetail` renders the right pane.
 */

const CLOUD_CREDENTIALS_URL = "https://console.cloud.google.com/apis/credentials";
const CLOUD_CONSENT_URL = "https://console.cloud.google.com/auth/overview";
const ADS_API_LIBRARY_URL = "https://console.cloud.google.com/apis/library/googleads.googleapis.com";

export type GoogleAdsClientView = {
  source: "workspace" | "platform" | null;
  workspaceClientId: string | null;
  platformAvailable: boolean;
  verifiedAt: string | null;
  registeredByEmail: string | null;
  connectedAgents: number;
  /** The redirect URI the Cloud project's OAuth client must list. */
  callbackUrl: string;
};

export function useGoogleAdsClient({ reloadKey = 0 }: { reloadKey?: number }) {
  const apiFetch = useWorkspaceApi();
  const { activeId } = useActiveWorkspace();

  const [view, setView] = React.useState<GoogleAdsClientView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const base = activeId ? `/api/admin/tenants/${activeId}/google-ads-client` : null;

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      if (!base) return;
      try {
        const res = await apiFetch(base, { cache: "no-store", signal });
        if (!res.ok) return;
        const body = (await res.json()) as { status?: GoogleAdsClientView | null };
        setView(body.status ?? null);
      } catch {
        // offline — leave it unknown
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [apiFetch, base],
  );

  React.useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load, reloadKey]);

  const save = React.useCallback(
    async (clientId: string, clientSecret: string) => {
      if (!base) return false;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await apiFetch(base, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientId, clientSecret }),
        });
        const body = (await res.json().catch(() => null)) as
          | { status?: GoogleAdsClientView; reconnectRequired?: number; error?: string }
          | null;
        if (!res.ok) throw new Error(body?.error ?? `Google Ads client setup failed ${res.status}`);
        if (body?.status) setView(body.status);
        setNotice(
          body?.reconnectRequired
            ? `verified:${body.reconnectRequired}`
            : "verified",
        );
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [apiFetch, base],
  );

  const remove = React.useCallback(async () => {
    if (!base) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(base, { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as
        | { status?: GoogleAdsClientView; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `Google Ads client removal failed ${res.status}`);
      if (body?.status) setView(body.status);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [apiFetch, base]);

  return { view, loading, busy, error, notice, save, remove };
}

/** Detail pane for the keychain's Google Ads Cloud project item. */
export function GoogleAdsClientDetail({
  client,
  canEdit,
}: {
  client: ReturnType<typeof useGoogleAdsClient>;
  canEdit: boolean;
}) {
  const t = useT();
  const { view, loading, busy, error, notice, save, remove } = client;
  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const [localError, setLocalError] = React.useState<string | null>(null);

  const configured = Boolean(view?.workspaceClientId);
  const connected = view?.connectedAgents ?? 0;

  const onSave = async () => {
    setLocalError(null);
    const parsed = parseGoogleAdsClient({ clientId, clientSecret });
    if (!parsed.ok) {
      setLocalError(parsed.error);
      return;
    }
    const ok = await save(parsed.clientId, parsed.clientSecret);
    // The secret never sits in the DOM after a submit, whatever the outcome.
    setClientSecret("");
    if (ok) setClientId("");
  };

  const noticeText =
    notice === "verified"
      ? t("Verified with Google and saved.")
      : notice?.startsWith("verified:")
        ? t("Verified with Google and saved. {n} existing Google Ads connections were issued under the previous client and need to be reconnected.", {
            n: notice.slice("verified:".length),
          })
        : null;

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-white p-1.5 ring-1 ring-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo/googleads.svg" alt="" className="size-full object-contain" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold tracking-tight">
              {t("Google Ads Cloud project")}
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {t(
                "The Google Cloud OAuth client this agent computer's Google Ads agents connect through.",
              )}
            </p>
          </div>
        </div>
        <div className="shrink-0">
          {loading ? null : configured ? (
            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              {t("Set")}
            </span>
          ) : view ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t("Not set")}
            </span>
          ) : null}
        </div>
      </div>

      <p className="max-w-3xl text-xs leading-5 text-muted-foreground">
        {t(
          "Google Ads API access belongs to a Google Cloud project — its consent screen, its access level, its daily quota — and Google asks each advertiser or agency to use its own. Register your project's OAuth client here and every Google Ads connection in this agent computer runs under it.",
        )}
      </p>

      {configured && view ? (
        <div className="max-w-3xl rounded-md border border-border bg-muted/30 p-3 text-[11px] leading-5 text-muted-foreground">
          <div className="flex items-center gap-1.5 text-foreground">
            <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="font-medium">{t("Client in use")}</span>
          </div>
          <code className="mt-1 block break-all font-mono text-[11px]">{view.workspaceClientId}</code>
          <p className="mt-1">
            {view.registeredByEmail
              ? t("Registered by {email}.", { email: view.registeredByEmail })
              : null}{" "}
            {t("{n} agents in this agent computer have a Google Ads connection.", { n: String(connected) })}
          </p>
        </div>
      ) : view?.platformAvailable ? (
        <p className="max-w-3xl text-[11px] leading-5 text-muted-foreground">
          {t(
            "Nothing registered — Google Ads connections in this agent computer currently use Agent OS's own Cloud project and share its quota with every other agent computer. Registering yours moves them onto your project.",
          )}
        </p>
      ) : view ? (
        <p className="max-w-3xl text-[11px] leading-5 text-muted-foreground">
          {t(
            "Nothing registered yet — agents cannot connect Google Ads in this agent computer until a client is set here.",
          )}
        </p>
      ) : null}

      {connected > 0 ? (
        <div className="flex items-start gap-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <p className="text-[11px] leading-5 text-muted-foreground">
            {t(
              "Replacing or removing the client disconnects the agent computer's existing Google Ads connections: Google ties each one to the client that issued it, so every agent has to reconnect afterwards.",
            )}
          </p>
        </div>
      ) : null}

      {loading ? (
        <Skeleton className="h-9 w-full max-w-md" />
      ) : canEdit ? (
        <div className="max-w-xl space-y-2">
          <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-5 text-muted-foreground">
            <li>
              {t("In Google Cloud, pick or create a project and enable the")}{" "}
              <a
                href={ADS_API_LIBRARY_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
              >
                Google Ads API
                <ExternalLink className="size-3" />
              </a>
              .
            </li>
            <li>
              {t("On the")}{" "}
              <a
                href={CLOUD_CONSENT_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
              >
                {t("OAuth consent screen")}
                <ExternalLink className="size-3" />
              </a>{" "}
              {t(
                "add the scope https://www.googleapis.com/auth/adwords. A Google Workspace organisation can choose Internal; otherwise choose External and publish the app — an app left in Testing expires connections every 7 days.",
              )}
            </li>
            <li>
              {t("Under")}{" "}
              <a
                href={CLOUD_CREDENTIALS_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
              >
                {t("Credentials")}
                <ExternalLink className="size-3" />
              </a>{" "}
              {t("create an OAuth client ID of type Web application with this redirect URI:")}
              {view?.callbackUrl ? (
                <code className="mt-1 block select-all break-all rounded bg-muted px-2 py-1 font-mono text-[11px] text-foreground">
                  {view.callbackUrl}
                </code>
              ) : null}
            </li>
            <li>{t("Paste the client ID and client secret below. The secret is checked with Google before it is saved.")}</li>
          </ol>
          <Input
            autoComplete="off"
            placeholder={t("Client ID (…apps.googleusercontent.com)")}
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
          />
          <Input
            type="password"
            autoComplete="off"
            placeholder={t("Client secret")}
            value={clientSecret}
            onChange={(event) => setClientSecret(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || !clientId.trim() || !clientSecret.trim()}
              onClick={() => void onSave()}
            >
              {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
              {configured ? t("Replace client") : t("Save client")}
            </Button>
            {configured ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void remove()}>
                <Trash2 className="mr-1 size-3.5" />
                {t("Remove")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-[11px] leading-5 text-muted-foreground">
          {t("Only an agent computer owner or admin can change this.")}
        </p>
      )}

      {localError ?? error ? (
        <p className="text-[11px] text-destructive">{localError ?? error}</p>
      ) : noticeText ? (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{noticeText}</p>
      ) : null}
    </div>
  );
}
