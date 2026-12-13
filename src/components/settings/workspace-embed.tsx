"use client";

import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Settings → Embed.
 *
 * Manages the per-workspace team embed: the enable toggle, the HMAC signing
 * secret host backends sign provision requests with, and the framing origins.
 * Modelled on workspace-general.tsx (load/save/error scaffolding) +
 * runtime-secrets.tsx (mask/reveal/copy/confirm-dialog).
 *
 * The API is admin-guarded for READS too (embed visitors are minted as
 * role='member', so a member view would hand the workspace's embed config to
 * the embedded visitors themselves). Members therefore never fetch — they get
 * a quiet admins-only notice, not a 403 error banner.
 *
 * See docs/embed-team.md and docs/plans/workspace-embed-settings.md.
 */

type EmbedState = {
  source: string;
  enabled: boolean;
  allowedOrigins: string[];
  hasSecret: boolean;
  secretMasked: string;
  secretGeneratedAt: string | null;
  agentEmbedUrlPattern: string;
  publicAgents: { slug: string; name: string }[];
  secret?: string;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Client-side origin validation for the add-origin box (the server re-validates
 * authoritatively via normalizeOrigin). Mirrors those rules but lives here so
 * the client bundle doesn't pull the server crypto module.
 */
function validateOrigin(input: string): { origin: string } | { error: string } {
  const raw = input.trim();
  if (!raw) return { error: "Origin can't be empty." };
  if (raw.includes("*")) return { error: "Wildcards aren't allowed — list each exact origin." };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: "Not a valid origin (expected e.g. https://app.example.com)." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { error: "Origin must use http or https." };
  }
  if (url.username || url.password) return { error: "Origin must not include credentials." };
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash) {
    return { error: "Use an origin only — no path, query, or fragment." };
  }
  const host = url.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
  if (url.protocol !== "https:" && !isLocal) {
    return { error: "Non-localhost origins must use https." };
  }
  return { origin: url.origin };
}

function useCopy(): [string | null, (id: string, text: string) => void] {
  const [copied, setCopied] = React.useState<string | null>(null);
  const copy = React.useCallback((id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    });
  }, []);
  return [copied, copy];
}

function CopyButton({
  id,
  value,
  copied,
  onCopy,
}: {
  id: string;
  value: string;
  copied: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  const t = useT();
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={() => onCopy(id, value)}
      aria-label={t("Copy")}
      className="shrink-0"
    >
      {copied === id ? (
        <Check className="size-3.5 text-emerald-600" />
      ) : (
        <Copy className="size-3.5" />
      )}
    </Button>
  );
}

export function WorkspaceEmbedSettings() {
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const {
    activeId,
    activeRole,
    loading: workspaceLoading,
  } = useActiveWorkspace();
  const canEdit = activeRole === "owner" || activeRole === "admin";

  const [state, setState] = React.useState<EmbedState | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [opError, setOpError] = React.useState<string | null>(null);
  // Allowed-origins add/remove errors render inline under that card, NOT the
  // page-top opError banner — same below-the-fold reasoning as genError: the
  // user is looking at the Add button, far from a top banner.
  const [originError, setOriginError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);

  const [revealed, setRevealed] = React.useState<string | null>(null);
  const [originDraft, setOriginDraft] = React.useState("");
  const [regenOpen, setRegenOpen] = React.useState(false);
  const [copied, copy] = useCopy();
  // Integration-guide fold. null = follow the default (open while setup is
  // incomplete, collapsed once the embed is fully configured); true/false =
  // the user toggled it explicitly.
  const [guideOpen, setGuideOpen] = React.useState<boolean | null>(null);

  const [genEmail, setGenEmail] = React.useState("");
  // The public agent the generated URL opens — the embed is per-agent only.
  // Defaults to the workspace's first public agent once state loads.
  const [genAgentSlug, setGenAgentSlug] = React.useState("");
  const [genUrl, setGenUrl] = React.useState<string | null>(null);
  // Generator errors render inline in the generator section, NOT the page-top
  // opError banner — the section sits below the fold, so a top banner is
  // invisible right when the user is looking at the Generate button.
  const [genError, setGenError] = React.useState<string | null>(null);
  const [sigLang, setSigLang] = React.useState<"node" | "python">("node");

  const refresh = React.useCallback(async () => {
    // The API 403s non-admin reads by design — don't fetch just to render
    // the rejection; the admins-only notice below covers this state.
    if (!activeId || !canEdit) return;
    setLoading(true);
    setError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${activeId}/embed`, {
        cache: "no-store",
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      setState((await r.json()) as EmbedState);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeId, apiFetch, canEdit]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep the generator's target pointing at a real public agent: default to
  // the first one, and reset if the selected agent stops being public.
  React.useEffect(() => {
    if (!state) return;
    setGenAgentSlug((cur) =>
      state.publicAgents.some((a) => a.slug === cur)
        ? cur
        : (state.publicAgents[0]?.slug ?? ""),
    );
  }, [state]);

  // Any successful write returns the fresh GET-shape state.
  const applyWrite = React.useCallback(
    async (
      op: string,
      init: RequestInit,
      // Which error slot the failure lands in. Defaults to the page-top banner;
      // origin ops pass setOriginError so the message renders under their card.
      setErr: (v: string | null) => void = setOpError,
    ): Promise<EmbedState | null> => {
      if (!activeId) return null;
      setBusy(op);
      setErr(null);
      try {
        const r = await apiFetch(`/api/admin/tenants/${activeId}/embed`, init);
        const body = (await r.json().catch(() => ({}))) as EmbedState & { error?: string };
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        return body;
      } catch (err) {
        setErr(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(null);
      }
    },
    [activeId, apiFetch],
  );

  const setEnabled = async (enabled: boolean) => {
    const next = await applyWrite("enabled", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (next) setState(next);
  };

  const addOrigin = async () => {
    const check = validateOrigin(originDraft);
    if ("error" in check) {
      setOriginError(t(check.error));
      return;
    }
    setOriginError(null);
    if (state?.allowedOrigins.includes(check.origin)) {
      setOriginDraft("");
      return;
    }
    const next = await applyWrite(
      "origin-add",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allowedOrigins: [...(state?.allowedOrigins ?? []), check.origin],
        }),
      },
      setOriginError,
    );
    if (next) {
      setState(next);
      setOriginDraft("");
    }
  };

  const removeOrigin = async (origin: string) => {
    const next = await applyWrite(
      `origin-del:${origin}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allowedOrigins: (state?.allowedOrigins ?? []).filter((o) => o !== origin),
        }),
      },
      setOriginError,
    );
    if (next) setState(next);
  };

  const reveal = async () => {
    if (!activeId) return;
    setBusy("reveal");
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${activeId}/embed?reveal=1`, {
        cache: "no-store",
      });
      const body = (await r.json().catch(() => ({}))) as EmbedState & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setRevealed(body.secret ?? null);
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const regenerate = async () => {
    const next = await applyWrite("regenerate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "regenerateSecret" }),
    });
    setRegenOpen(false);
    if (next) {
      // POST returns { secret, secretMasked, secretGeneratedAt } — reveal it once
      // and refresh the rest of the state.
      setRevealed(next.secret ?? null);
      await refresh();
    }
  };

  const generateEmbedUrl = async () => {
    if (!activeId) return;
    setBusy("generate-url");
    setGenError(null);
    setGenUrl(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${activeId}/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generateUrl",
          email: genEmail.trim(),
          agentSlug: genAgentSlug,
        }),
      });
      const body = (await r.json().catch(() => ({}))) as { embedUrl?: string; error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setGenUrl(body.embedUrl ?? null);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const canEnable = Boolean(state?.hasSecret) && (state?.allowedOrigins.length ?? 0) > 0;
  const secretDisplay = revealed ?? state?.secretMasked ?? "";

  // Setup-flow progress. The sections render as numbered steps in dependency
  // order (secret → origins → enable — the enable switch literally requires
  // the first two), the guide folds once setup is complete, and the URL
  // generator closes the flow as the verification step.
  const stepSecretDone = Boolean(state?.hasSecret);
  const stepOriginsDone = (state?.allowedOrigins.length ?? 0) > 0;
  const stepEnabledDone = Boolean(state?.enabled);
  const setupComplete = stepSecretDone && stepOriginsDone && stepEnabledDone;
  const firstPendingStep = !stepSecretDone ? 1 : !stepOriginsDone ? 2 : !stepEnabledDone ? 3 : null;
  const guideExpanded = guideOpen ?? !setupComplete;

  return (
    <SettingsPage
      title={t("Embed")}
      description={t("Let a host site frame this agent computer's agents. The host's backend signs each visitor in with the signing secret below.")}
      actions={canEdit ? <SettingsRefreshButton onClick={() => void refresh()} loading={loading} disabled={!activeId} /> : null}
    >
      {!canEdit && activeRole !== null ? (
        <div className="rounded-lg border bg-muted/30 p-3 text-sm leading-relaxed text-muted-foreground">
          {t("Embed settings are only available to the agent computer owner and admins.")}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">
            {t("Failed to load embed settings:")}
          </span>{" "}
          <span className="text-muted-foreground">{error}</span>
        </div>
      ) : null}

      {opError ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <span className="font-medium text-amber-700 dark:text-amber-300">{opError}</span>
        </div>
      ) : null}

      {!activeId ? (
        workspaceLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {t("No active agent computer.")}
          </div>
        )
      ) : !canEdit ? (
        // Members never fetch (the API is admin-only) — the notice above is
        // the whole page for them; a skeleton would spin forever. While the
        // role is still resolving, keep the skeleton to avoid a notice flash.
        activeRole === null ? <Skeleton className="h-48 w-full" /> : null
      ) : state === null && !error ? (
        <Skeleton className="h-48 w-full" />
      ) : state ? (
        <>
          {/* Step 1 — Signing secret ---------------------------------------- */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <header className="flex items-center gap-2 border-b bg-muted/20 px-5 py-4 text-sm font-medium">
              <StepBadge n={1} done={stepSecretDone} attention={firstPendingStep === 1} />
              {t("Signing secret")}
            </header>
            <div className="flex flex-col gap-4 p-5">
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t(
                  "The host backend HMAC-signs each provision request with this secret. Keep it server-side — it never reaches a browser.",
                )}
              </p>
              {state.hasSecret ? (
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/30 px-2 py-1.5 font-mono text-xs">
                    {secretDisplay}
                  </code>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => (revealed ? setRevealed(null) : void reveal())}
                    disabled={!canEdit || busy === "reveal"}
                    className="gap-1"
                  >
                    {busy === "reveal" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : revealed ? (
                      <EyeOff className="size-3" />
                    ) : (
                      <Eye className="size-3" />
                    )}
                    {revealed ? t("Hide") : t("Reveal")}
                  </Button>
                  <CopyButton
                    id="secret"
                    value={revealed ?? ""}
                    copied={copied}
                    onCopy={(id) => {
                      if (revealed) copy(id, revealed);
                      else void reveal();
                    }}
                  />
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setRegenOpen(true)}
                    disabled={!canEdit || busy === "regenerate"}
                    className="gap-1"
                  >
                    <RefreshCw className="size-3" />
                    {t("Regenerate")}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm leading-relaxed text-muted-foreground">{t("No secret generated yet.")}</span>
                  <Button
                    size="xs"
                    onClick={() => void regenerate()}
                    disabled={!canEdit || busy === "regenerate"}
                    className="ml-auto gap-1"
                  >
                    {busy === "regenerate" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Plus className="size-3" />
                    )}
                    {t("Generate secret")}
                  </Button>
                </div>
              )}
            </div>
          </section>

          {/* Step 2 — Allowed origins --------------------------------------- */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <header className="flex items-center gap-2 border-b bg-muted/20 px-5 py-4 text-sm font-medium">
              <StepBadge n={2} done={stepOriginsDone} attention={firstPendingStep === 2} />
              {t("Allowed origins")}
            </header>
            <div className="flex flex-col gap-4 p-5">
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("Sites allowed to frame this agent computer (the CSP frame-ancestors allow-list). Origin only — no path.")}
              </p>
              {state.allowedOrigins.length > 0 ? (
                <ul className="divide-y rounded-md border">
                  {state.allowedOrigins.map((origin) => (
                    <li key={origin} className="flex items-center gap-2 px-3 py-2">
                      <code className="min-w-0 flex-1 truncate font-mono text-xs">{origin}</code>
                      {canEdit ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => void removeOrigin(origin)}
                          disabled={busy === `origin-del:${origin}`}
                          aria-label={t("Remove")}
                          className="shrink-0"
                        >
                          {busy === `origin-del:${origin}` ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Trash2 className="size-3" />
                          )}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm leading-relaxed text-muted-foreground">{t("No origins yet.")}</p>
              )}
              {canEdit ? (
                <div className="flex items-center gap-2">
                  <Input
                    value={originDraft}
                    onChange={(e) => setOriginDraft(e.target.value)}
                    placeholder="https://app.example.com"
                    className="font-mono text-xs"
                    disabled={busy === "origin-add"}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addOrigin();
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void addOrigin()}
                    disabled={busy === "origin-add" || originDraft.trim().length === 0}
                    className="shrink-0 gap-1"
                  >
                    {busy === "origin-add" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Plus className="size-3.5" />
                    )}
                    {t("Add")}
                  </Button>
                </div>
              ) : null}
              {originError ? (
                <div className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" />
                  <span>{originError}</span>
                </div>
              ) : null}
            </div>
          </section>

          {/* Step 3 — Turn it on (requires steps 1+2) ------------------------ */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <header className="flex items-center gap-2 border-b bg-muted/20 px-5 py-4 text-sm font-medium">
              <StepBadge n={3} done={stepEnabledDone} attention={firstPendingStep === 3} />
              {t("Status")}
            </header>
            <div className="flex flex-col gap-4 p-5 @md/agent:flex-row @md/agent:items-center @md/agent:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      state.enabled
                        ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                        : "text-muted-foreground",
                    )}
                  >
                    {state.enabled ? t("Enabled") : t("Disabled")}
                  </Badge>
                  <span className="text-sm leading-relaxed text-muted-foreground">
                    {t("Source: {source}", { source: state.source })}
                  </span>
                </div>
                <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
                  {t(
                    "Embedded visitors share this agent computer — heavy embed traffic competes with your own agents for the same box.",
                  )}
                </p>
                {!canEnable && !state.enabled ? (
                  <p className="max-w-xl text-[11px] text-amber-700 dark:text-amber-300">
                    {t("Add a signing secret and at least one allowed origin before enabling.")}
                  </p>
                ) : null}
              </div>
              <div className="shrink-0">
                {state.enabled ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void setEnabled(false)}
                    disabled={!canEdit || busy === "enabled"}
                    className="gap-1.5"
                  >
                    {busy === "enabled" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    {t("Disable")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => void setEnabled(true)}
                    disabled={!canEdit || !canEnable || busy === "enabled"}
                    className="gap-1.5"
                  >
                    {busy === "enabled" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    {t("Enable")}
                  </Button>
                )}
              </div>
            </div>
          </section>

          {/* Step 4 — Put it on the host site (guide; folds once set up) ----- */}
          <section className="overflow-hidden rounded-xl border bg-card">
            <button
              type="button"
              onClick={() => setGuideOpen(!guideExpanded)}
              aria-expanded={guideExpanded}
              className="flex w-full items-center gap-3 bg-muted/20 px-5 py-4 text-left text-sm font-medium transition-colors hover:bg-muted/40"
            >
              <StepBadge n={4} />
              {t("Integration guide")}
              <ChevronDown
                className={cn(
                  "ml-auto size-3.5 transition-transform",
                  guideExpanded && "rotate-180",
                )}
              />
            </button>
            {guideExpanded ? (
              <div className="flex flex-col gap-5 border-t p-5 text-sm leading-relaxed">
                <p className="text-muted-foreground">
                  {t(
                    "Your backend signs the logged-in user's email and puts the signature straight into the iframe src — one template line, no API call, per user. Keep the secret server-side.",
                  )}
                </p>
                <GuideRow
                  label={t("Source (wire value)")}
                  value={state.source}
                  copyId="guide-source"
                  copied={copied}
                  onCopy={copy}
                />
                <div className="space-y-1">
                  <div className="text-sm font-medium">
                    {t("Signature")}
                  </div>
                  <p className="text-muted-foreground">
                    {t("Compute {field} as an HMAC over {payload}:", {
                      field: "sig",
                      payload: "source|email",
                    })}
                  </p>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ["node", "Node.js"],
                        ["python", "Python"],
                      ] as const
                    ).map(([lang, label]) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setSigLang(lang)}
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                          sigLang === lang
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <CodeBlock
                    id="guide-sig"
                    code={
                      sigLang === "node" ? nodeSnippet(state.source) : pySnippet(state.source)
                    }
                    copied={copied}
                    onCopy={copy}
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium">
                    {t("Iframe")}
                  </div>
                  <p className="text-muted-foreground">
                    {t(
                      "The URL opens one public agent's chat — put the agent's slug in the path. The first visit shows a one-time intro for that agent, then opens the chat.",
                    )}
                  </p>
                  <CodeBlock
                    id="guide-iframe"
                    code={iframeSample(state.agentEmbedUrlPattern)}
                    copied={copied}
                    onCopy={copy}
                  />
                  {state.publicAgents.length > 0 ? (
                    <p className="text-muted-foreground">
                      {t("Public agents in this agent computer: {slugs}", {
                        slugs: state.publicAgents.map((a) => a.slug).join(", "),
                      })}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">
                      {t("No public agents yet — set an agent's run visibility to public first.")}
                    </p>
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t(
                    "Each logged-in visitor gets their own signed URL from that one line. Frame it on one of the allowed origins above.",
                  )}
                </p>
              </div>
            ) : null}
          </section>

          {/* Optional — verify with a signed test URL. Deliberately NOT a
              numbered step: the flow is complete after 1–4; this is a testing
              aid, marked with a dashed badge + 任意 chip instead. */}
          {canEdit ? (
            <section className="overflow-hidden rounded-xl border bg-card">
              <header className="flex items-center gap-2 border-b bg-muted/20 px-5 py-4 text-sm font-medium">
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/40 text-muted-foreground">
                  <Code2 className="size-2.5" />
                </span>
                {t("Generate embed URL")}
                <Badge
                  variant="outline"
                  className="h-4 px-1 text-[9px] font-normal text-muted-foreground"
                >
                  {t("Optional")}
                </Badge>
              </header>
              <div className="flex flex-col gap-4 p-5">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(
                    "Enter a member email to get a ready-to-open embed URL — the server signs it with the secret above.",
                  )}
                </p>
                <div className="flex flex-col gap-3 @md/agent:flex-row @md/agent:items-end">
                  {state.publicAgents.length > 0 ? (
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="text-sm font-medium">
                        {t("Link target")}
                      </span>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy === "generate-url"}
                              className="h-9 justify-between gap-2 font-normal @md/agent:w-56"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span className="size-4 shrink-0 overflow-hidden">
                                  <AgentAvatar
                                    slug={genAgentSlug}
                                    name={
                                      state.publicAgents.find((a) => a.slug === genAgentSlug)
                                        ?.name
                                    }
                                  />
                                </span>
                                <span className="truncate">
                                  {state.publicAgents.find((a) => a.slug === genAgentSlug)
                                    ?.name ?? genAgentSlug}
                                </span>
                              </span>
                              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                            </Button>
                          }
                        />
                        <DropdownMenuContent align="start" className="w-64">
                          {state.publicAgents.map((a) => (
                            <DropdownMenuItem
                              key={a.slug}
                              className="gap-2"
                              onClick={() => setGenAgentSlug(a.slug)}
                            >
                              <span className="size-4 shrink-0 overflow-hidden">
                                <AgentAvatar slug={a.slug} name={a.name} />
                              </span>
                              <span className="min-w-0 truncate">{a.name}</span>
                              {genAgentSlug === a.slug ? (
                                <Check className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
                              ) : null}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  ) : null}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-sm font-medium">
                      {t("Member email")}
                    </span>
                    <Input
                      value={genEmail}
                      onChange={(e) => setGenEmail(e.target.value)}
                      placeholder="staff@store.example"
                      type="email"
                      aria-label={t("Member email")}
                      className="h-9 font-mono text-xs"
                      disabled={busy === "generate-url"}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && genEmail.trim()) {
                          e.preventDefault();
                          void generateEmbedUrl();
                        }
                      }}
                    />
                  </div>
                  <Button
                    size="sm"
                    onClick={() => void generateEmbedUrl()}
                    disabled={
                      !state.enabled ||
                      !genEmail.trim() ||
                      !genAgentSlug ||
                      busy === "generate-url"
                    }
                    className="h-9 shrink-0 gap-1.5"
                  >
                    {busy === "generate-url" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Code2 className="size-3.5" />
                    )}
                    {t("Generate URL")}
                  </Button>
                </div>
                {!state.enabled ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    {t("Enable the embed first.")}
                  </p>
                ) : null}
                {state.publicAgents.length === 0 ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    {t("No public agents yet — set an agent's run visibility to public first.")}
                  </p>
                ) : null}
                {genError ? (
                  <div className="flex items-start gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/5 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="mt-px size-3.5 shrink-0" />
                    {/* t() so known server messages (e.g. "already an Agent OS
                        account") localize; unknown ones fall through verbatim. */}
                    <span>{t(genError)}</span>
                  </div>
                ) : null}
                {genUrl ? (
                  <div className="space-y-1">
                    <div className="text-sm font-medium">
                      {t("Embed URL")}
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/30 px-2 py-1.5 font-mono text-xs">
                        {genUrl}
                      </code>
                      <CopyButton id="gen-url" value={genUrl} copied={copied} onCopy={copy} />
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => window.open(genUrl, "_blank", "noopener,noreferrer")}
                        className="shrink-0 gap-1"
                      >
                        <ExternalLink className="size-3" />
                        {t("Open")}
                      </Button>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t(
                        "Open it on an allowed origin. It stays valid until you rotate the signing secret.",
                      )}
                    </p>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          <Dialog open={regenOpen} onOpenChange={(open) => !busy && setRegenOpen(open)}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>
                  {state.hasSecret ? t("Regenerate signing secret?") : t("Generate signing secret?")}
                </DialogTitle>
                <DialogDescription>
                  {state.hasSecret
                    ? t("The current secret stops working immediately. Every host that signs provision requests must be updated with the new secret, or their visitors can't load the embed.")
                    : t("Creates the HMAC secret the host backend signs provision requests with. You'll see the value once — copy it into the host's config.")}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setRegenOpen(false)} disabled={busy === "regenerate"}>
                  {t("Cancel")}
                </Button>
                <Button type="button" onClick={() => void regenerate()} disabled={busy === "regenerate"} className="gap-1.5">
                  {busy === "regenerate" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  {state.hasSecret ? t("Regenerate") : t("Generate")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      ) : null}
    </SettingsPage>
  );
}

function iframeSample(urlPattern: string): string {
  return `<iframe\n  src="${urlPattern}"\n  style="width:100%;height:100%;border:0"\n></iframe>`;
}

/**
 * Copy-paste HMAC snippets for the host's backend. `email` stays a literal
 * `${email}` / `{email}` placeholder for the host to fill; the source is baked in.
 */
function nodeSnippet(source: string): string {
  return [
    'import { createHmac } from "node:crypto";',
    "",
    'const sig = createHmac("sha256", SECRET)',
    "  .update(`" + source + "|${email}`)",
    '  .digest("base64url");',
  ].join("\n");
}

function pySnippet(source: string): string {
  return [
    "import base64, hashlib, hmac",
    "",
    'msg = f"' + source + '|{email}".encode()',
    "sig = base64.urlsafe_b64encode(",
    "    hmac.new(SECRET.encode(), msg, hashlib.sha256).digest()",
    ').rstrip(b"=").decode()',
  ].join("\n");
}

/**
 * Step marker for the embed setup flow: green check when done, amber ring when
 * it's the next thing to do, quiet number otherwise.
 */
function StepBadge({ n, done, attention }: { n: number; done?: boolean; attention?: boolean }) {
  if (done) {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
        <Check className="size-2.5" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold",
        attention
          ? "border-amber-500/70 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-muted-foreground/40 text-muted-foreground",
      )}
    >
      {n}
    </span>
  );
}

function GuideRow({
  label,
  value,
  copyId,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copyId: string;
  copied: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="text-sm font-medium">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/30 px-2 py-1.5 font-mono">
          {value}
        </code>
        <CopyButton id={copyId} value={value} copied={copied} onCopy={onCopy} />
      </div>
    </div>
  );
}

function CodeBlock({
  id,
  code,
  copied,
  onCopy,
}: {
  id: string;
  code: string;
  copied: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-md border bg-muted/30 px-3 py-2 font-mono text-[11px] leading-relaxed">
        {code}
      </pre>
      <div className="absolute right-1 top-1">
        <CopyButton id={id} value={code} copied={copied} onCopy={onCopy} />
      </div>
    </div>
  );
}
