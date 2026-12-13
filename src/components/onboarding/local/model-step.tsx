"use client";

import { ArrowRight, Check, Copy, Eye, EyeOff, Loader2, RefreshCw } from "lucide-react";
import * as React from "react";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { useCodexConnect } from "@/components/connect/use-codex-connect";
import { useSetOneSecret } from "@/components/onboarding/owner-setup/set-one-secret-field";
import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT, type Locale } from "@/lib/i18n";
import type { LocalProvider, LocalProviders } from "@/lib/local/providers";
import { starterIsOnTheWay, type StarterSpecialistAnswer } from "@/lib/local/starter-specialists";
import { cn } from "@/lib/utils";

import { LOCAL_WELCOME_COPY, type LocalWelcomeCopy } from "./copy";
import {
  ANTHROPIC_API_KEY,
  OPENAI_API_KEY,
  canContinue,
  codexChoice,
  keyAlreadySaved,
  modelSource,
  planName,
  type CodexChoice,
} from "./provider-step";
import { WelcomeContent, WelcomeFooter, WelcomeStep } from "./welcome-layout";

/** What the person left the model step with. */
export type ModelStepAnswer = {
  /** A ChatGPT plan is chosen or an API key is saved. False is "Set up later". */
  withModel: boolean;
  /** The Mac's Codex is signed in to a ChatGPT plan (or the plan was chosen here), so Codex Ada is being added or already is. */
  codexOnTheWay: boolean;
  /** The Mac has Claude Code, so Claude Code Cody is being added or already is. */
  codyOnTheWay: boolean;
};

/**
 * Step 2 of the local edition's welcome: a model (docs/plans/mac-first-launch.md,
 * section 4).
 *
 * Two cards, one per provider, both always open:
 *
 * - **OpenAI**: the ChatGPT plan Codex is signed in to on this Mac, asked
 *   through the same route as Settings → Providers, or an OpenAI API key.
 *   Nothing of the plan is copied or stored: Codex keeps its sign-in
 *   (`src/lib/local/codex-cli.ts`).
 * - **Anthropic**: an API key. The seeded agents name OpenAI models, so a
 *   person who leaves with only this key has them moved onto the Claude model
 *   of the same tier (`switch-to-anthropic` route; `modelSource`).
 *
 * Claude Code is not shown: no agent runs on its sign-in, and Settings →
 * Providers is where it is listed.
 *
 * The step only answers. On the first run the welcome's last screen comes next
 * (`AgentsStep`), which is what records the welcome as finished. With "Set up
 * later" the app's "API key needed" notices open this step again until a model
 * is connected.
 *
 * `reopened`: the person came back through one of those notices. Both ways out
 * then only close the step, so they stay on the page they were on.
 */
export function ModelStep({
  tenantId,
  locale,
  reopened = false,
  onAnswered,
}: {
  tenantId: string;
  locale: Locale;
  reopened?: boolean;
  onAnswered: (answer: ModelStepAnswer) => void;
}) {
  const copy = LOCAL_WELCOME_COPY[locale];
  const apiFetch = useWorkspaceApi();
  const secrets = useRuntimeSecretStatus();

  const [codex, setCodex] = React.useState<LocalProvider | null>(null);
  const [checking, setChecking] = React.useState(true);
  const [checkError, setCheckError] = React.useState<string | null>(null);
  const [planOn, setPlanOn] = React.useState(false);
  const [openaiKeySavedNow, setOpenaiKeySavedNow] = React.useState(false);
  const [anthropicKeySavedNow, setAnthropicKeySavedNow] = React.useState(false);
  const [moving, setMoving] = React.useState(false);
  const [moveError, setMoveError] = React.useState<string | null>(null);
  const answeredRef = React.useRef(false);
  const { refreshAgents } = useRuntimeAgents();

  const connect = useCodexConnect({
    tenantId,
    // This step asks about Codex itself, once.
    detectCli: false,
    onConnected: () => setPlanOn(true),
  });

  // Ask Codex about itself, and whether the agents already run on the plan (a
  // person who quit after choosing it comes back to this step).
  const check = React.useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const [found, connection] = await Promise.all([
        apiFetch(`/api/admin/tenants/${tenantId}/local-providers`, { cache: "no-store" }),
        apiFetch(`/api/admin/tenants/${tenantId}/codex-oauth`, { cache: "no-store" }).catch(() => null),
      ]);
      const body = (await found.json().catch(() => ({}))) as Partial<LocalProviders> & { error?: string };
      if (!found.ok || !body.codex) throw new Error(body.error ?? `HTTP ${found.status}`);
      setCodex(body.codex);
      if (connection?.ok) {
        const status = ((await connection.json().catch(() => ({}))) as { status?: string }).status;
        if (status === "active") setPlanOn(true);
      }
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  }, [apiFetch, tenantId]);

  React.useEffect(() => {
    void check();
  }, [check]);

  // On the first run, add what this Mac calls for: Claude Code Cody when the
  // Mac has Claude Code, and Codex Ada when its Codex is signed in to a ChatGPT
  // plan, whichever model is chosen below. Asked here because the agent
  // computer exists by now, and early enough that they are usually listed when
  // the next screen opens. Safe to ask again: one that is there is only reported.
  const [codyOnTheWay, setCodyOnTheWay] = React.useState(false);
  const [adaOnTheWay, setAdaOnTheWay] = React.useState(false);
  React.useEffect(() => {
    if (reopened) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch(`/api/admin/tenants/${tenantId}/local-starters`, { method: "POST" });
        if (!res.ok) return;
        const body = (await res.json().catch(() => ({}))) as {
          cody?: StarterSpecialistAnswer;
          ada?: StarterSpecialistAnswer;
        };
        if (cancelled) return;
        setCodyOnTheWay(starterIsOnTheWay(body.cody));
        setAdaOnTheWay(starterIsOnTheWay(body.ada));
      } catch {
        // Either can still be added from Talent.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, reopened, tenantId]);

  const choice = codex ? codexChoice(codex) : null;
  const openaiKeySaved = openaiKeySavedNow || keyAlreadySaved(secrets.keys, secrets.ready, OPENAI_API_KEY);
  const anthropicKeySaved =
    anthropicKeySavedNow || keyAlreadySaved(secrets.keys, secrets.ready, ANTHROPIC_API_KEY);
  const source = modelSource({ planOn, openaiKeySaved, anthropicKeySaved });
  const hasModel = canContinue(source);
  // Codex Ada is on the way when this Mac called for it above, or when a plan
  // chosen here added it: a Mac that signs in to Codex only now, at this step,
  // gets Ada through the connect. Otherwise the next screen shows Ada only if
  // the agent computer lists it.
  const codexStatus = connect.specialist?.status;
  const codexOnTheWay = adaOnTheWay || codexStatus === "installing" || codexStatus === "already";

  const answer = (withModel: boolean) => {
    if (answeredRef.current) return;
    answeredRef.current = true;
    onAnswered({ withModel, codexOnTheWay, codyOnTheWay });
  };

  // With only an Anthropic key, the agents are moved onto Claude models before
  // anything opens: as seeded they name OpenAI models, which that key cannot run.
  const onContinue = async () => {
    if (source !== "anthropic-key") {
      answer(true);
      return;
    }
    if (moving) return;
    setMoving(true);
    setMoveError(null);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/agents/switch-to-anthropic`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        failed?: { slug: string; error: string }[];
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      if (body.failed?.length) {
        throw new Error(body.failed.map((one) => `${one.slug}: ${one.error}`).join("; "));
      }
      // The list the app holds still names the old models, and its "API key
      // needed" notices are read from it.
      await refreshAgents().catch(() => {});
      answer(true);
    } catch (err) {
      setMoveError(copy.switchFailed.replace("{error}", err instanceof Error ? err.message : String(err)));
    } finally {
      setMoving(false);
    }
  };

  const runsOn =
    source === "openai-key" ? copy.runsOnOpenaiKey : source === "anthropic-key" ? copy.runsOnAnthropicKey : null;
  // The plan says so in its own block. What comes next belongs to the first run only.
  const note = !hasModel
    ? copy.laterNote
    : [runsOn, reopened ? null : copy.nextNote].filter(Boolean).join(" ") || null;

  return (
    <WelcomeStep labelledBy="local-welcome-model-title">
      {/* Wide, like the agents step: the two providers sit side by side, so the
          step fits the window in its longest state too (Codex not installed). */}
      <WelcomeContent wide>
        <div className="flex items-center gap-2.5">
          <BrandMark px={30} title="" className="size-[30px]" />
          <span className="text-sm font-semibold tracking-tight">Agent OS</span>
        </div>

        <div className="mt-7 space-y-3">
          {/* Opened again from a notice, it is not a step of anything. */}
          {reopened ? null : (
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
              {copy.modelEyebrow}
            </p>
          )}
          <h1
            id="local-welcome-model-title"
            className="whitespace-pre-line text-[28px] font-semibold leading-tight tracking-tight text-balance"
          >
            {copy.modelTitle}
          </h1>
          <p className="max-w-[34rem] text-sm leading-6 text-muted-foreground text-pretty">{copy.modelIntro}</p>
        </div>

        <div className="mt-6 grid gap-3 md:grid-cols-2 md:items-start">
          <ProviderCard logo="/logo/chatgpt.webp" name="OpenAI" sub={copy.openaiSub}>
            {codex && choice ? (
              <PlanBlock
                provider={codex}
                choice={choice}
                copy={copy}
                planOn={planOn}
                connect={connect}
                checking={checking}
                onCheckAgain={() => void check()}
              />
            ) : (
              <Block title={copy.planTitle}>
                {checkError ? (
                  <>
                    <p role="alert" className="break-words text-destructive">
                      {copy.checkFailed.replace("{error}", checkError)}
                    </p>
                    <CheckAgainButton label={copy.checkAgain} checking={checking} onClick={() => void check()} />
                  </>
                ) : (
                  <p role="status" className="flex items-center gap-2">
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                    {copy.looking}
                  </p>
                )}
              </Block>
            )}
            <KeyBlock
              tenantId={tenantId}
              secretKey={OPENAI_API_KEY}
              copy={copy}
              label={copy.keyLabel}
              placeholder="sk-..."
              saved={openaiKeySaved}
              onSaved={() => setOpenaiKeySavedNow(true)}
            />
          </ProviderCard>

          {/* Only when the cards are stacked: side by side they read as a choice already. */}
          <div
            className="flex items-center gap-3 px-1 text-[11px] font-medium text-muted-foreground md:hidden"
            aria-hidden
          >
            <span className="h-px flex-1 bg-border" />
            {copy.or}
            <span className="h-px flex-1 bg-border" />
          </div>

          {/* The shorter card's column also carries the one line about both keys,
              in room that would be empty, so the step is no taller for it. */}
          <div className="space-y-3">
            <ProviderCard logo="/logo/claude.svg" name="Anthropic" sub={copy.anthropicSub}>
              <KeyBlock
                tenantId={tenantId}
                secretKey={ANTHROPIC_API_KEY}
                copy={copy}
                label={copy.anthropicKeyLabel}
                placeholder="sk-ant-..."
                saved={anthropicKeySaved}
                onSaved={() => setAnthropicKeySavedNow(true)}
              />
            </ProviderCard>
            <p className="px-1 text-[11px] leading-[1.6] text-muted-foreground">{copy.keyKept}</p>
          </div>
        </div>

        {note ? (
          <p className="mt-4 rounded-lg bg-muted/50 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">{note}</p>
        ) : null}
      </WelcomeContent>
      <WelcomeFooter error={moveError}>
        {/* "Set up later" is for a person with no model. With one connected it
            led on to a screen saying the agents cannot reply, which was untrue. */}
        {hasModel ? (
          <span />
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="h-9 px-3 text-muted-foreground"
            disabled={moving}
            onClick={() => answer(false)}
          >
            {copy.later}
          </Button>
        )}
        <Button
          type="button"
          className="h-9 gap-1.5 px-4"
          disabled={!hasModel || moving}
          onClick={() => void onContinue()}
        >
          {copy.continue}
          {moving ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRight className="size-3.5" />}
        </Button>
      </WelcomeFooter>
    </WelcomeStep>
  );
}

/* ---------------------------------------------------------------- the cards */

/** One provider: its mark and name, then the ways to use its models, one block each. */
function ProviderCard({
  logo,
  name,
  sub,
  children,
}: {
  logo: string;
  name: string;
  sub: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-3 px-4 py-3.5">
        <div className="size-9 shrink-0 overflow-hidden rounded-lg bg-white p-1.5 ring-1 ring-border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo} alt="" className="size-full object-contain" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight">{name}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/** One way to use a provider's models: a small title, how it stands, and what to do. */
function Block({
  title,
  titleFor,
  aside,
  children,
}: {
  title: string;
  /** The box this title names, when the block has one. */
  titleFor?: string;
  /** How it stands, next to the title. */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2.5 border-t bg-muted/20 px-4 py-3 text-xs leading-5 text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-xs font-semibold text-foreground">
          {titleFor ? <label htmlFor={titleFor}>{title}</label> : title}
        </h3>
        {aside}
      </div>
      {children}
    </div>
  );
}

function StateDot({ on, label }: { on: boolean | "warn" | "bad"; label: string }) {
  const dot =
    on === true
      ? "bg-emerald-500"
      : on === "warn"
        ? "bg-amber-500"
        : on === "bad"
          ? "bg-rose-500"
          : "bg-muted-foreground/40";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden />
      {label}
    </span>
  );
}

/* ------------------------------------------------------------------- Codex */

/** The ChatGPT plan, as Codex was found on this Mac: its state, then what the step offers for it. */
function PlanBlock({
  provider,
  choice,
  copy,
  planOn,
  connect,
  checking,
  onCheckAgain,
}: {
  provider: LocalProvider;
  choice: CodexChoice;
  copy: LocalWelcomeCopy;
  planOn: boolean;
  connect: ReturnType<typeof useCodexConnect>;
  checking: boolean;
  onCheckAgain: () => void;
}) {
  const t = useT();
  const failed = connect.migration?.failed.length ?? 0;
  const state = {
    plan: { label: t("Signed in"), on: true },
    "other-sign-in": { label: t("No plan"), on: "warn" },
    "signed-out": { label: t("Signed out"), on: "warn" },
    "not-installed": { label: t("Not installed"), on: false },
    error: { label: t("Not answering"), on: "bad" },
  }[provider.state] as { label: string; on: boolean | "warn" | "bad" };

  return (
    <Block
      title={copy.planTitle}
      aside={
        <>
          <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px]">
            Codex{provider.version ? ` ${provider.version}` : ""}
          </span>
          <StateDot on={state.on} label={state.label} />
          {provider.state === "plan" ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium">
              {planName("ChatGPT", provider.planType)}
            </span>
          ) : null}
          {/* The account this Mac's Codex is signed in to, as Codex reports it. */}
          {provider.email ? <span className="break-all">{provider.email}</span> : null}
        </>
      }
    >
      {planOn ? (
        <>
          <p className="flex items-start gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
            <Check className="mt-0.5 size-3.5 shrink-0" />
            {copy.planOn}
          </p>
          {failed > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-amber-700 dark:text-amber-300">
              <span>{t("{count} agents couldn't switch.", { count: failed })}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={connect.busy}
                onClick={() => void connect.retryMigration()}
                className="gap-1.5"
              >
                {connect.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t("Retry")}
              </Button>
            </div>
          ) : null}
        </>
      ) : choice.kind === "plan" ? (
        <>
          <p>{copy.planFound}</p>
          <div>
            <Button
              type="button"
              className="h-9 gap-1.5 px-4"
              disabled={connect.busy}
              onClick={() => void connect.connectWithCli()}
            >
              {connect.busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {copy.usePlan}
            </Button>
          </div>
        </>
      ) : choice.kind === "error" ? (
        <>
          <p className="break-words text-destructive">
            {copy.codexNotAnswering.replace("{error}", choice.detail ?? "").trim()}
          </p>
          <CheckAgainButton label={copy.checkAgain} checking={checking} onClick={onCheckAgain} />
        </>
      ) : (
        <>
          <p>
            {choice.kind === "api-key"
              ? copy.codexKeySignIn
              : choice.kind === "sign-in"
                ? copy.codexSignedOut
                : copy.codexNotInstalled}
          </p>
          {choice.commands.map((command) => (
            <Command key={command} value={command} />
          ))}
          <CheckAgainButton label={copy.checkAgain} checking={checking} onClick={onCheckAgain} />
        </>
      )}
      {connect.error ? (
        <p role="alert" className="break-words text-destructive">
          {connect.error}
        </p>
      ) : null}
    </Block>
  );
}

/* ----------------------------------------------------------------- API key */

/**
 * A provider's API key: whether one is saved, one line about billing and where
 * the key is kept, the box and Save. The key goes where Settings → Keychain
 * keeps it (`useSetOneSecret`).
 */
function KeyBlock({
  tenantId,
  secretKey,
  copy,
  label,
  placeholder,
  saved,
  onSaved,
}: {
  tenantId: string;
  secretKey: string;
  copy: LocalWelcomeCopy;
  /** Billing, and what the key does here. */
  label: string;
  placeholder: string;
  /** A key is saved, now or on an earlier launch. */
  saved: boolean;
  onSaved: () => void;
}) {
  const t = useT();
  const field = useSetOneSecret({ tenantId, secretKey, onSaved });
  const inputId = React.useId();

  return (
    <Block
      title={copy.keyTitle}
      titleFor={inputId}
      aside={<StateDot on={saved} label={saved ? t("Saved") : t("Not set")} />}
    >
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void field.save();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Input
            id={inputId}
            type={field.show ? "text" : "password"}
            value={field.value}
            onChange={(event) => field.setValue(event.target.value)}
            placeholder={saved ? t("Key saved — replace it any time") : placeholder}
            autoComplete="off"
            spellCheck={false}
            className={cn("h-9 bg-background px-3 pr-10 text-sm", field.value && "font-mono")}
          />
          {field.value ? (
            <button
              type="button"
              aria-label={field.show ? t("Hide value") : t("Show value")}
              className="absolute inset-y-0 right-2 my-auto flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => field.setShow((shown) => !shown)}
            >
              {field.show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          ) : null}
        </div>
        <Button
          type="submit"
          variant={saved ? "outline" : "default"}
          className="h-9 shrink-0 gap-1.5 px-3.5"
          disabled={!field.value.trim() || field.saving}
        >
          {field.saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {saved ? t("Update") : t("Save")}
        </Button>
      </form>
      {field.error ? (
        <p role="alert" className="break-words text-destructive">
          {field.error}
        </p>
      ) : (
        <p className="text-[11px] leading-[1.6]">{label}</p>
      )}
    </Block>
  );
}

/* ------------------------------------------------------------------ shared */

function CheckAgainButton({ label, checking, onClick }: { label: string; checking: boolean; onClick: () => void }) {
  return (
    <div>
      <Button type="button" size="sm" variant="outline" disabled={checking} onClick={onClick} className="gap-1.5">
        <RefreshCw className={cn("size-3.5", checking && "animate-spin")} />
        {label}
      </Button>
    </div>
  );
}

/** A command to run in Terminal, with a button that copies it. */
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
        type="button"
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
