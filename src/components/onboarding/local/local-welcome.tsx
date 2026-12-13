"use client";

import { ArrowRight, Laptop, Loader2 } from "lucide-react";
import * as React from "react";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { ProvisionLoader } from "@/components/runtime/runtime-create-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { consumeProvisionStream } from "@/lib/api/provision-stream";
import type { ProvisioningStage } from "@/lib/api/runtime-provisioning";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import {
  COMPUTER_NAME_MAX,
  FALLBACK_COMPUTER_NAME,
  PERSON_NAME_MAX,
  type HostIdentity,
} from "@/lib/local/host-identity-values";
import { supabaseBrowser } from "@/lib/supabase/browser";

import { AgentsStep } from "./agents-step";
import { LOCAL_WELCOME_COPY, type LocalWelcomeCopy } from "./copy";
import { ModelStep, type ModelStepAnswer } from "./model-step";
import { OPEN_LOCAL_MODEL_STEP_EVENT } from "./open-model-step";
import { localWelcomeScreen, type LocalWelcomeStep } from "./welcome-step";
import { WelcomeContent, WelcomeFooter, WelcomeStep } from "./welcome-layout";

/**
 * The welcome of a local edition, shown in place of the cloud's username box,
 * create-or-join box and owner setup wizard (`AppShellWithOnboarding`).
 *
 * Step 1, `names`: this Mac's name and the person's name, read from macOS and
 * already filled in. Continue saves them and creates the one agent computer.
 *
 * Step 2, `model`: the provider step (`ModelStep`). Codex as found on this
 * Mac, an API key, or "Set up later".
 *
 * Step 3, `agents`: the agents that are already here and the specialists that
 * can be added (`AgentsStep`). Leaving it records the agent computer in
 * `onboarded_workspaces` (POST /api/app/onboarding), so the welcome does not
 * open by itself again.
 *
 * After "Set up later" a first message with no model opens step 2 again, and
 * so do the app's key buttons while a model's key is all that is missing
 * (`openLocalModelStep`). Opened that way it only closes when done: the person
 * stays on the page they were on.
 */
export function LocalWelcome({
  step,
  fallbackLocale,
  workspaceTenantId,
}: {
  /** Null once the welcome is finished. It stays mounted to be opened again. */
  step: LocalWelcomeStep | null;
  /** The saved language. Step 1 uses the Mac's own once it is known; step 2 is shown in this one. */
  fallbackLocale: Locale;
  /** The agent computer, once it exists. Step 2 needs it. */
  workspaceTenantId: string;
}) {
  // The page's own answer ("not finished") stays as it was until the next
  // load, so what happened in this one is remembered here.
  const [finished, setFinished] = React.useState(false);
  const [reopened, setReopened] = React.useState(false);
  const [answer, setAnswer] = React.useState<ModelStepAnswer | null>(null);
  // Kept across Back: the model step forgets that its connect started adding Codex Ada.
  const [codexOnTheWay, setCodexOnTheWay] = React.useState(false);
  const [codyOnTheWay, setCodyOnTheWay] = React.useState(false);
  React.useEffect(() => {
    const open = () => setReopened(true);
    window.addEventListener(OPEN_LOCAL_MODEL_STEP_EVENT, open);
    return () => window.removeEventListener(OPEN_LOCAL_MODEL_STEP_EVENT, open);
  }, []);

  const screen = localWelcomeScreen({
    step,
    hasAgentComputer: Boolean(workspaceTenantId),
    modelAnswered: answer !== null,
    finished,
    reopened,
  });
  if (screen === "names") return <NamesStep fallbackLocale={fallbackLocale} />;
  if (!screen) return null;
  if (screen === "agents") {
    return (
      <AgentsStep
        tenantId={workspaceTenantId}
        locale={fallbackLocale}
        withModel={answer?.withModel ?? false}
        codexOnTheWay={codexOnTheWay}
        codyOnTheWay={codyOnTheWay}
        onBack={() => setAnswer(null)}
        onFinished={() => {
          setFinished(true);
          setReopened(false);
        }}
      />
    );
  }
  return (
    <ModelStep
      tenantId={workspaceTenantId}
      locale={fallbackLocale}
      reopened={screen === "model-again"}
      onAnswered={(next) => {
        if (screen === "model-again") {
          // Opened from a notice: it only closes.
          setReopened(false);
          return;
        }
        if (next.codexOnTheWay) setCodexOnTheWay(true);
        if (next.codyOnTheWay) setCodyOnTheWay(true);
        setAnswer(next);
      }}
    />
  );
}

type Loaded = { identity: HostIdentity };

function NamesStep({ fallbackLocale }: { fallbackLocale: Locale }) {
  // Nothing is drawn in a language until the Mac's own is known, so the screen
  // never opens in one language and flips to another.
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      let identity: HostIdentity | null = null;
      try {
        const res = await fetch("/api/local/identity", { cache: "no-store" });
        if (res.ok) identity = ((await res.json()) as { identity?: HostIdentity }).identity ?? null;
      } catch {
        // The boxes open with the fallbacks.
      }
      if (cancelled) return;
      setLoaded({
        identity: identity ?? {
          computerName: FALLBACK_COMPUTER_NAME,
          personName: "",
          shortName: "",
          locale: fallbackLocale,
        },
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [fallbackLocale]);

  return (
    <WelcomeStep labelledBy="local-welcome-title">
      {loaded ? (
        // Provisioning progress uses the locale the person is setting up.
        <LocaleProvider initialLocale={loaded.identity.locale}>
          <NamesForm identity={loaded.identity} copy={LOCAL_WELCOME_COPY[loaded.identity.locale]} />
        </LocaleProvider>
      ) : (
        <WelcomeContent>
          <div className="flex justify-center" aria-busy="true">
            <span id="local-welcome-title" className="sr-only">Agent OS</span>
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        </WelcomeContent>
      )}
    </WelcomeStep>
  );
}

type SetupAnswer = { ok?: boolean; error?: string; stage?: string; tenant?: { slug?: string } };

function NamesForm({ identity, copy }: { identity: HostIdentity; copy: LocalWelcomeCopy }) {
  const [name, setName] = React.useState(identity.personName);
  const [computerName, setComputerName] = React.useState(identity.computerName);
  const [pending, setPending] = React.useState(false);
  const [stage, setStage] = React.useState<ProvisioningStage | null>(null);
  const [startedAt, setStartedAt] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const nameRef = React.useRef<HTMLInputElement>(null);
  const continueRef = React.useRef<HTMLButtonElement>(null);

  // With both boxes filled, Return continues. With no name, the caret waits in its box.
  React.useEffect(() => {
    if (identity.personName) continueRef.current?.focus();
    else nameRef.current?.focus();
  }, [identity.personName]);

  const trimmedName = name.trim().replace(/\s+/g, " ");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!trimmedName) {
      setError(copy.nameRequired);
      nameRef.current?.focus();
      return;
    }
    setError(null);
    setPending(true);
    setStage(null);
    setStartedAt(Date.now());
    try {
      const res = await fetch("/api/local/setup", {
        method: "POST",
        headers: {
          Accept: "text/event-stream",
          "Content-Type": "application/json",
          "X-Funfo-Provision-Stream": "1",
        },
        body: JSON.stringify({ name: trimmedName, computerName, locale: identity.locale }),
      });
      // A stream of stages when the agent computer is being created; one plain
      // answer when it already existed, or when nothing could start.
      let answer: SetupAnswer | null;
      if (res.ok && res.body && res.headers.get("content-type")?.includes("text/event-stream")) {
        answer = await consumeProvisionStream(res.body, setStage);
      } else {
        answer = (await res.json().catch(() => null)) as SetupAnswer | null;
        if (!res.ok) answer = { ok: false, error: answer?.error ?? `HTTP ${res.status}`, stage: answer?.stage };
      }
      if (!answer?.ok) {
        throw new Error(`${answer?.error ?? "no answer"}${answer?.stage ? ` [${answer.stage}]` : ""}`);
      }

      // The session still carries the old name; renew it before the app loads.
      await supabaseBrowser()
        .auth.refreshSession()
        .catch(() => {});
      // A full load, so the app starts over in the language just saved and
      // with the agent computer selected.
      window.location.assign(answer.tenant?.slug ? `/${answer.tenant.slug}` : "/app");
    } catch (err) {
      setError(copy.failed.replace("{error}", err instanceof Error ? err.message : String(err)));
      setPending(false);
      setStage(null);
      setStartedAt(null);
    }
  }

  if (pending) {
    return (
      <WelcomeContent>
        <div className="mx-auto w-full max-w-sm">
          <h1 id="local-welcome-title" className="sr-only">
            {copy.title}
          </h1>
          <ProvisionLoader stage={stage} startedAt={startedAt} />
          <p className="mt-2 text-center text-xs text-muted-foreground">{copy.creatingNote}</p>
        </div>
      </WelcomeContent>
    );
  }

  const shownComputerName = computerName.trim() || FALLBACK_COMPUTER_NAME;

  return (
    <>
      <WelcomeContent>
        <form id="local-welcome-names" onSubmit={onSubmit} noValidate>
          <div className="flex items-center gap-2.5">
            <BrandMark px={30} title="" className="size-[30px]" />
            <span className="text-sm font-semibold tracking-tight">Agent OS</span>
          </div>

          <div className="mt-9 space-y-3">
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">{copy.eyebrow}</p>
            <h1 id="local-welcome-title" className="whitespace-pre-line text-[28px] font-semibold leading-tight tracking-tight text-balance">
              {copy.title}
            </h1>
            <p className="text-sm leading-6 text-muted-foreground text-pretty">{copy.intro}</p>
          </div>

          <div className="mt-7 flex items-center gap-3.5 rounded-xl border bg-card px-4 py-3.5">
            <Laptop className="size-7 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{shownComputerName}</p>
              <p className="text-xs text-muted-foreground">{copy.thisMac}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
              {copy.onThisMac}
            </span>
          </div>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="local-welcome-name" className="block text-xs font-medium">
                {copy.nameLabel}
              </label>
              <Input
                id="local-welcome-name"
                ref={nameRef}
                name="name"
                autoComplete="name"
                value={name}
                maxLength={PERSON_NAME_MAX}
                placeholder={copy.namePlaceholder}
                aria-invalid={Boolean(error) && !trimmedName}
                aria-describedby="local-welcome-name-hint"
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                className="h-10 px-3 text-sm"
              />
              <p id="local-welcome-name-hint" className="text-xs leading-5 text-muted-foreground">
                {identity.personName ? copy.nameHint : copy.nameHintEmpty}
              </p>
            </div>
            <div className="space-y-2">
              <label htmlFor="local-welcome-computer" className="block text-xs font-medium">
                {copy.computerLabel}
              </label>
              <Input
                id="local-welcome-computer"
                name="computerName"
                autoComplete="off"
                value={computerName}
                maxLength={COMPUTER_NAME_MAX}
                placeholder={FALLBACK_COMPUTER_NAME}
                aria-describedby="local-welcome-computer-hint"
                onChange={(event) => setComputerName(event.target.value)}
                className="h-10 px-3 text-sm"
              />
              <p id="local-welcome-computer-hint" className="text-xs leading-5 text-muted-foreground">
                {copy.computerHint}
              </p>
            </div>
          </div>

          <p className="mt-6 rounded-lg bg-muted/50 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">{copy.note}</p>
        </form>
      </WelcomeContent>
      <WelcomeFooter error={error}>
        <span className="text-xs text-muted-foreground">{copy.noAccount}</span>
        <Button ref={continueRef} type="submit" form="local-welcome-names" className="h-9 gap-1.5 px-4">
          {copy.continue}
          <ArrowRight className="size-3.5" />
        </Button>
      </WelcomeFooter>
    </>
  );
}
