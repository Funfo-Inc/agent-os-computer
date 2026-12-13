"use client";

import { AlertTriangle, ArrowRight, Check, Copy, Loader2, Plug } from "lucide-react";
import * as React from "react";

import { useCodexConnect } from "@/components/connect/use-codex-connect";
import { CODEX_INSTALL_COMMAND } from "@/components/onboarding/local/provider-step";
import { CodexSpecialistNote } from "@/components/onboarding/owner-setup/chatgpt-subscription-card";
import { CodexFallbackSection, useCodexSubscription } from "@/components/settings/codex-subscription";
import { KeychainPointer, ProviderApiKeys } from "@/components/settings/provider-api-keys";
import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspacePath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { LocalProvider, LocalProviders } from "@/lib/local/providers";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

/**
 * Settings → Providers, in a local edition (the cloud's is
 * `CloudProvidersSettings`).
 *
 * Codex and Claude Code as the person already has them on this computer:
 * installed or not, which version, where, and who is signed in. Agent OS runs
 * on those sign-ins as they are, so there is nothing to connect for them and
 * no key to paste. Below them, the model API keys (`ProviderApiKeys`); every
 * other key stays in Keychain.
 *
 * - Codex: the switch runs the agents on the ChatGPT plan Codex is signed in
 *   to. Codex keeps the sign-in (`src/lib/local/codex-cli.ts`).
 * - Claude Code: shown as it is. A Claude plan works only inside Claude Code,
 *   so agents cannot run on it. Claude Code Cody runs Claude Code inside the
 *   agent computer and signs in there, from its own card
 *   (docs/coding-tool-sign-in.md), so nothing uses this sign-in.
 */
export function LocalProvidersSettings() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { activeRole } = useActiveWorkspace();
  const canManage = activeRole === "owner" || activeRole === "admin";
  const [reloadKey, setReloadKey] = React.useState(0);

  const providers = useRuntimeResource<LocalProviders>(
    settingsKeys.runtime("local-providers"),
    async (id, signal) => {
      const res = await apiFetch(`/api/admin/tenants/${id}/local-providers`, { cache: "no-store", signal });
      const body = (await res.json().catch(() => ({}))) as LocalProviders & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      return body;
    },
  );
  const codexSub = useCodexSubscription({ reloadKey });

  const [refreshing, setRefreshing] = React.useState(false);
  const refresh = async () => {
    setRefreshing(true);
    setReloadKey((key) => key + 1);
    try {
      await providers.refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <SettingsPage
      title={t("Providers")}
      description={t(
        "Codex and Claude Code on this computer, and your model API keys. Agent OS uses each tool's own sign-in, and never copies or stores it.",
      )}
      actions={canManage ? <SettingsRefreshButton onClick={() => void refresh()} loading={refreshing} /> : undefined}
    >
      {activeRole === null ? null : !canManage ? (
        <div className="rounded-lg border p-4 text-xs text-muted-foreground">
          {t("Providers are available to agent computer owners and admins.")}
        </div>
      ) : providers.error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">{t("Failed to load:")}</span>{" "}
          <span className="text-muted-foreground">{providers.error}</span>
        </div>
      ) : !providers.data ? (
        <>
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </>
      ) : (
        <>
          <CodexCard provider={providers.data.codex} sub={codexSub} />
          <ClaudeCodeCard provider={providers.data.claudeCode} />
          <ProviderApiKeys reloadKey={reloadKey} />
          <KeychainPointer />
        </>
      )}
    </SettingsPage>
  );
}

/* ------------------------------------------------------------------- Codex */

function CodexCard({
  provider,
  sub,
}: {
  provider: LocalProvider;
  sub: ReturnType<typeof useCodexSubscription>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspacePath = useWorkspacePath();
  const tenantId = sub.tenantId;
  const connect = useCodexConnect({
    tenantId: tenantId ?? "",
    detectCli: false,
    onConnected: () => void sub.refresh(),
  });
  const [turningOff, setTurningOff] = React.useState(false);
  const [offError, setOffError] = React.useState<string | null>(null);

  // "On" covers a connection that needs attention too: the person chose to
  // run agents on the plan, and turning it off is still the way out.
  const status = sub.data?.status ?? null;
  const on = status !== null && status !== "disconnected";
  const ready = provider.state === "plan";
  const busy = connect.busy || turningOff;

  const toggle = async () => {
    if (!tenantId || busy) return;
    setOffError(null);
    if (!on) {
      await connect.connectWithCli();
      return;
    }
    setTurningOff(true);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/codex-oauth`, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      await sub.refresh();
    } catch (err) {
      setOffError(err instanceof Error ? err.message : String(err));
    } finally {
      setTurningOff(false);
    }
  };

  const error = connect.error ?? offError ?? sub.error;
  const { migration } = connect;

  return (
    <ProviderCard
      name="Codex"
      logo="/logo/chatgpt.webp"
      planBrand="ChatGPT"
      provider={provider}
      action={
        sub.loading ? (
          <Skeleton className="h-5 w-9 shrink-0 rounded-full" />
        ) : (
          <div className="flex shrink-0 items-center gap-2">
            {busy ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={t("Run agents on this plan")}
              // Turning it on needs the plan; turning it off always works.
              disabled={busy || !tenantId || (!on && !ready)}
              onClick={() => void toggle()}
              className={cn(
                "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50",
                on ? "agent-os-switch-checked" : "bg-muted-foreground/30",
              )}
            >
              <span
                className={cn(
                  "size-4 rounded-full shadow-sm transition-transform",
                  on ? "translate-x-4 bg-white" : "bg-background",
                )}
              />
            </button>
          </div>
        )
      }
    >
      <div>
        <p className="font-medium text-foreground">{t("Run agents on this plan")}</p>
        <p className="mt-0.5">
          {on
            ? t(
                "On. Your agents run on your ChatGPT plan. Codex keeps the sign-in, and Agent OS reads it each time an agent needs it.",
              )
            : t("Off. Turn it on to run your agents on your ChatGPT plan, with no API key.")}
        </p>
        {/* The switch is about the agents' own models. Codex Ada runs Codex
            itself, so Ada uses this sign-in either way, and the page says so:
            turning the switch off does not take the plan away from Ada. */}
        {ready ? (
          <p className="mt-1.5">{t("Codex Ada codes with this sign-in whether this is on or off.")}</p>
        ) : null}
      </div>

      {on && !ready ? (
        <Warning>
          {t(
            "Agents are set to run on your ChatGPT plan, but Codex is not signed in to one on this computer. They cannot run until it is.",
          )}
        </Warning>
      ) : null}
      {status === "error" && sub.data?.error ? <Warning tone="rose">{sub.data.error}</Warning> : null}
      {error ? <Warning tone="rose">{error}</Warning> : null}

      <SetupSteps
        name="Codex"
        provider={provider}
        installCommand={CODEX_INSTALL_COMMAND}
        signInCommand="codex login"
        otherSignIn={t(
          "Codex is signed in with an API key, not a ChatGPT plan. To run agents on that key, save it under API keys below. To use a plan, sign in again with ChatGPT.",
        )}
      />

      {migration ? (
        <div className="rounded-md border bg-background p-3">
          {migration.failed.length > 0 ? (
            <>
              <p className="text-amber-700 dark:text-amber-300">
                {migration.migrated > 0
                  ? `${t("Switched {count} agents to your subscription.", { count: migration.migrated })} `
                  : ""}
                {t("{count} agents couldn't switch.", { count: migration.failed.length })}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void connect.retryMigration()}
                disabled={busy}
                className="mt-2 gap-1.5"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
                {t("Retry")}
              </Button>
            </>
          ) : (
            <p className="font-medium text-emerald-700 dark:text-emerald-300">
              {migration.migrated > 0
                ? t("Switched {count} agents to your subscription.", { count: migration.migrated })
                : t("Your agents are already on your subscription.")}
            </p>
          )}
          <CodexSpecialistNote specialist={connect.specialist} />
        </div>
      ) : null}

      {tenantId && sub.data ? (
        // The fallback picker measures this container for its own layout.
        <div className="@container/subscription text-foreground">
          <CodexFallbackSection tenantId={tenantId} connected={sub.connected} canEdit={sub.canEdit} />
        </div>
      ) : null}
      {on ? (
        <a
          href={workspacePath("/audit/overview")}
          className="inline-flex w-fit items-center gap-1.5 rounded-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t("View token usage")}
          <ArrowRight className="size-3.5" />
        </a>
      ) : null}
    </ProviderCard>
  );
}

/* ------------------------------------------------------------- Claude Code */

function ClaudeCodeCard({ provider }: { provider: LocalProvider }) {
  const t = useT();
  return (
    <ProviderCard name="Claude Code" logo="/logo/claude.svg" planBrand="Claude" provider={provider}>
      {provider.state === "plan" ? (
        <p>
          {t(
            "Nothing in Agent OS uses this sign-in. Claude Code Cody runs Claude Code inside the agent computer and signs in there: add Cody from Talent, then sign in from the Claude Code card on Cody's page.",
          )}
        </p>
      ) : null}
      <SetupSteps
        name="Claude Code"
        provider={provider}
        installCommand="curl -fsSL https://claude.ai/install.sh | bash"
        signInCommand="claude auth login"
        otherSignIn={t("Claude Code is signed in without a Claude plan: an API key, or a cloud provider.")}
      />
    </ProviderCard>
  );
}

/* ------------------------------------------------------------------ shared */

function ProviderCard({
  name,
  logo,
  planBrand,
  provider,
  action,
  children,
}: {
  name: string;
  logo: string;
  /** "ChatGPT" or "Claude": what the plan is a plan of. */
  planBrand: string;
  provider: LocalProvider;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  const state = {
    plan: { label: t("Signed in"), dot: "bg-emerald-500" },
    "other-sign-in": { label: t("No plan"), dot: "bg-amber-500" },
    "signed-out": { label: t("Signed out"), dot: "bg-amber-500" },
    "not-installed": { label: t("Not installed"), dot: "bg-muted-foreground/40" },
    error: { label: t("Not answering"), dot: "bg-rose-500" },
  }[provider.state];
  const plan =
    provider.state === "plan"
      ? provider.planType
        ? `${planBrand} ${provider.planType.charAt(0).toUpperCase()}${provider.planType.slice(1)}`
        : planBrand
      : null;

  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-start gap-3 p-4">
        <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-white p-1.5 ring-1 ring-border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo} alt="" className="size-full object-contain" />
        </div>
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight">{name}</h2>
            {provider.version ? (
              <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {provider.version}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className={cn("size-1.5 shrink-0 rounded-full", state.dot)} />
              {state.label}
            </span>
            {plan ? (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium">{plan}</span>
            ) : null}
            {provider.email ? <span className="break-all">{provider.email}</span> : null}
          </div>
          {provider.path ? (
            <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground/80">{provider.path}</div>
          ) : null}
        </div>
        {action}
      </div>
      <div className="flex flex-col gap-3 border-t bg-muted/20 p-4 text-xs leading-relaxed text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

/** What to do when the tool is missing, signed out, on another kind of sign-in, or silent. Nothing when it is ready. */
function SetupSteps({
  name,
  provider,
  installCommand,
  signInCommand,
  otherSignIn,
}: {
  name: string;
  provider: LocalProvider;
  installCommand: string;
  signInCommand: string;
  otherSignIn: string;
}) {
  const t = useT();
  switch (provider.state) {
    case "not-installed":
      return (
        <>
          <p>
            {t("{name} is not installed on this computer. Install it in a terminal, then press Refresh.", { name })}
          </p>
          <Command value={installCommand} />
        </>
      );
    case "signed-out":
      return (
        <>
          <p>{t("{name} is installed but signed out. Sign in from a terminal, then press Refresh.", { name })}</p>
          <Command value={signInCommand} />
        </>
      );
    case "other-sign-in":
      return (
        <>
          <p>{otherSignIn}</p>
          <Command value={signInCommand} />
        </>
      );
    case "error":
      return (
        <Warning tone="rose">
          {t("{name} did not answer.", { name })}
          {provider.detail ? ` ${provider.detail}` : ""}
        </Warning>
      );
    default:
      return null;
  }
}

function Command({ value }: { value: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // The command is on screen to select by hand.
    }
  };
  return (
    <div className="flex items-center gap-1 rounded-md border bg-background py-1 pr-1 pl-2.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-foreground">
        {value}
      </code>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={copied ? t("Copied") : t("Copy")}
        onClick={() => void copy()}
        className="shrink-0 text-muted-foreground"
      >
        {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
      </Button>
    </div>
  );
}

function Warning({ tone = "amber", children }: { tone?: "amber" | "rose"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border p-3",
        tone === "rose"
          ? "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300"
          : "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300",
      )}
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
