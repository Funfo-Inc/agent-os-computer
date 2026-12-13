"use client";

import { Check, Loader2, Plug } from "lucide-react";
import * as React from "react";

import {
  useCodexConnect,
  type CodexMigrationResult,
  type CodexSpecialistResult,
} from "@/components/connect/use-codex-connect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { looksLikeCodexPaste } from "@/lib/serverless/codex-callback";

import { MockBrowser } from "./mock-browser";

/**
 * The "give your agents a brain" connect card: the workspace's own ChatGPT
 * (Codex) subscription. Drives the real inline flow through `useCodexConnect`
 * (POST to start + open the sign-in tab, PUT to finish with the pasted callback
 * URL). The flow is control-plane only, so it works even while the agent
 * computer is still warming up. The animated `MockBrowser` teaches the
 * otherwise-confusing copy-URL step.
 *
 * The callback lands on an unreachable `localhost:1455` page — OpenAI's client
 * permits no other redirect — and the way home is to copy that page's URL and
 * paste it here (a plain Cmd-V into the box submits directly).
 *
 * Used in two homes: the owner setup wizard (the card shows its own
 * connected celebration) and Settings → Keychain, which passes `onConnected`
 * to adopt the migration result and swap to its own connected/manage view.
 */
export function ChatgptSubscriptionCard({
  tenantId,
  onConnected,
}: {
  tenantId: string;
  /**
   * Called after a successful connect with the roster-migration result and
   * what happened to the Codex specialist.
   */
  onConnected?: (
    migration: CodexMigrationResult | null,
    specialist: CodexSpecialistResult | null,
  ) => void;
}) {
  const t = useT();
  const {
    stage,
    busy,
    error,
    pasted,
    setPasted,
    migration,
    specialist,
    start,
    submit,
    finish,
    retryMigration,
    reset,
    cli,
    connectWithCli,
  } = useCodexConnect({ tenantId, onConnected });

  if (stage === "connected") {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5 text-center">
        <span className="flex size-9 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
          <Check className="size-5" />
        </span>
        <p className="text-sm font-medium">
          {t("ChatGPT connected — your agents have a brain.")}
        </p>
        {/* Connecting already moved the roster onto the subscription — no
            separate confirm. Only surface a retry when some agents failed. */}
        {migration && migration.failed.length > 0 ? (
          <>
            <p className="text-xs text-balance text-muted-foreground">
              {migration.migrated > 0
                ? `${t("Switched {count} agents to your subscription.", { count: migration.migrated })} `
                : ""}
              {t("{count} agents couldn't switch.", { count: migration.failed.length })}
            </p>
            <Button type="button" size="sm" variant="outline" className="mt-1" onClick={() => void retryMigration()} disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
              {t("Retry")}
            </Button>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {migration && migration.migrated > 0
              ? t("Switched {count} agents to your subscription.", { count: migration.migrated })
              : t("Your agents are already on your subscription.")}
          </p>
        )}
        <CodexSpecialistNote specialist={specialist} />
        {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{t("Use your ChatGPT subscription")}</h3>
        <span className="ml-auto rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
          {t("Recommended")}
        </span>
      </div>

      {/* A local edition, with Codex already signed in on this computer: one
          click, and nothing to approve or paste. */}
      {stage === "idle" && cli ? (
        <div className="mb-3 space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="text-sm font-medium">{t("Codex is signed in on this computer")}</p>
          <p className="text-xs text-balance text-muted-foreground">
            {cli.email ? `${t("Signed in as {email}.", { email: cli.email })} ` : ""}
            {t(
              "Your agents can use the same ChatGPT plan. Nothing is copied: Agent OS asks Codex for access each time it needs it.",
            )}
          </p>
          <Button type="button" className="w-full" onClick={() => void connectWithCli()} disabled={busy}>
            {busy ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Check className="mr-1.5 size-4" />}
            {t("Use this sign-in")}
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">{t("Or sign in another way:")}</p>
        </div>
      ) : null}

      <MockBrowser autoplay={stage === "idle"} phase={stage === "paste" ? "callback" : undefined} />

      {stage === "idle" ? (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-balance text-muted-foreground">
            {t(
              "Sign in once and every agent thinks on your own ChatGPT plan — no API key, no per-token bill.",
            )}
          </p>
          <Button type="button" className="w-full" onClick={() => void start()} disabled={busy}>
            {busy ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Plug className="mr-1.5 size-4" />}
            {t("Connect ChatGPT")}
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">
            {t("Requires a paid ChatGPT plan (Plus / Pro / Business).")}
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted-foreground">
            {t("Approve in the tab that opened, then copy the whole URL it lands on and paste it here:")}
          </p>
          <div className="flex items-stretch gap-2">
            <Input
              value={pasted}
              autoFocus
              onChange={(event) => setPasted(event.target.value)}
              onPaste={(event) => {
                // Pasting the callback IS the confirmation — asking for a
                // second click on Finish adds nothing but a step to miss.
                const text = event.clipboardData.getData("text");
                if (!looksLikeCodexPaste(text)) return;
                event.preventDefault();
                setPasted(text.trim());
                void submit(text);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void finish();
                }
              }}
              placeholder="http://localhost:1455/auth/callback?code=..."
              className="font-mono text-xs"
            />
            <Button type="button" size="sm" onClick={() => void finish()} disabled={busy || !pasted.trim()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {t("Finish")}
            </Button>
          </div>
          <button
            type="button"
            onClick={reset}
            className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {t("Start over")}
          </button>
        </div>
      )}

      {error ? <p className="mt-2 text-[11px] text-destructive">{error}</p> : null}
    </div>
  );
}

/**
 * One line about the coding agent the subscription brings along. Only the
 * two outcomes a person can act on are worded: it is on its way (look in
 * Agents shortly), or it could not be added automatically (hire it from the
 * hub). "Already on the team" and the quieter skips say nothing — the agent
 * is either there or one click away, and the connect is the news here.
 */
export function CodexSpecialistNote({
  specialist,
}: {
  specialist: CodexSpecialistResult | null;
}) {
  const t = useT();
  if (!specialist) return null;
  if (specialist.status === "installing") {
    return (
      <p className="text-xs text-balance text-muted-foreground">
        {t(
          "Codex Ada, a coding agent that runs on this subscription, is joining your team — look for it in Agents in a minute or two.",
        )}
      </p>
    );
  }
  if (specialist.status === "failed" || specialist.status === "skipped") {
    return (
      <p className="text-xs text-balance text-muted-foreground">
        {t(
          "Codex Ada, a coding agent that runs on this subscription, couldn't be added automatically — hire it from the Agents hub whenever you like.",
        )}
      </p>
    );
  }
  return null;
}
