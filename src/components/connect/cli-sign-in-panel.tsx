"use client";

import * as React from "react";
import { ExternalLink, Loader2, LogIn, LogOut } from "lucide-react";

import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  signInLink,
  type ComputerSignInAction,
  type SignInLaneStatus,
} from "@/lib/connections/computer-sign-in-view";
import { useT } from "@/lib/i18n";
import type { QueryKey } from "@tanstack/react-query";

/**
 * A coding tool's own sign-in, made on the agent computer (Claude Code and
 * GitHub in the Mac app: `computer-sign-in.ts`).
 *
 * The page only relays: "start", what the tool printed, and the one code
 * Claude Code asks for. The tool's own words are shown as they are; the link
 * in them is also offered as a button. Nothing typed here is kept: the code
 * goes straight to the tool on the agent computer.
 */

const POLL_MS = 2_000;

/**
 * Load a sign-in's status from `url` and drive it. `post` and `remove` say how
 * this place sends a step and a sign-out (a connection lane and the agent
 * computer's own ChatGPT sign-in use different routes).
 */
export function useComputerSignIn<T extends SignInLaneStatus>(input: {
  queryKey: QueryKey;
  statusUrl: (tenantId: string) => string;
  step: (tenantId: string, action: ComputerSignInAction, text?: string) => { url: string; body: unknown };
  signOutUrl: (tenantId: string) => string;
}) {
  const apiFetch = useWorkspaceApi();
  const { statusUrl, step, signOutUrl } = input;
  const { data, tenantId, error, loading, refresh, setData } = useRuntimeResource<T | null>(
    input.queryKey,
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        const r = await apiFetch(statusUrl(id), { cache: "no-store", signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as T;
      },
      [apiFetch, statusUrl],
    ),
  );
  const [busy, setBusy] = React.useState<ComputerSignInAction | null>(null);
  const [opError, setOpError] = React.useState<string | null>(null);

  // While the tool waits for the person, ask what it has printed since.
  const running = data?.signIn?.session?.state === "running";
  React.useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);

  const send = React.useCallback(
    async (action: ComputerSignInAction, text?: string): Promise<boolean> => {
      if (!tenantId) return false;
      setBusy(action);
      setOpError(null);
      try {
        const request =
          action === "signout"
            ? apiFetch(signOutUrl(tenantId), { method: "DELETE" })
            : (() => {
                const { url, body } = step(tenantId, action, text);
                return apiFetch(url, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                });
              })();
        const r = await request;
        const body = (await r.json().catch(() => ({}))) as T & { error?: string };
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        if (action === "signout") await refresh();
        else setData(body);
        return true;
      } catch (err) {
        setOpError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [apiFetch, refresh, setData, signOutUrl, step, tenantId],
  );

  return { data, tenantId, loading, error: opError ?? error, busy, send, refresh };
}

export function CliSignInPanel({
  tool,
  vendor,
  status,
  busy,
  error,
  onAction,
  intro,
}: {
  /** The tool's name as its vendor writes it ("Claude Code", "GitHub"). */
  tool: string;
  /** Whose page the person approves on ("Anthropic", "GitHub"). */
  vendor: string;
  status: SignInLaneStatus | null;
  busy: ComputerSignInAction | null;
  error: string | null;
  onAction: (action: ComputerSignInAction, text?: string) => Promise<boolean>;
  /** What this sign-in is for, in the card's own words. */
  intro: React.ReactNode;
}) {
  const t = useT();
  const [code, setCode] = React.useState("");
  const view = status?.signIn ?? null;
  const session = view?.session ?? null;
  const running = session?.state === "running";
  const signedIn = view?.signedIn === true;
  const canManage = status?.canManage !== false;
  const link = running && session ? signInLink(session.output) : null;
  const notInstalled = view ? !view.installed : false;
  // The agent computer is asleep, could not be asked, or the tool did not say.
  // Not "signed out": the button then checks first, and only starts a sign-in
  // when there is none (the agent computer decides: cli-signin.ts `start`).
  const unknown = !running && !signedIn && (view === null || view.signedIn === null) && !session;

  const sendCode = async () => {
    const value = code.trim();
    if (!value) return;
    if (await onAction("input", value)) setCode("");
  };

  return (
    <div className="max-w-prose space-y-3">
      <p className="text-xs leading-5 text-muted-foreground">{intro}</p>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t(
          "You approve on {vendor}'s own page. The sign-in stays with {tool} on this agent computer; Agent OS does not store it.",
          { vendor, tool },
        )}
      </p>

      {signedIn ? (
        <div className="rounded-lg border bg-muted/20 p-3 text-xs">
          <p className="text-muted-foreground">
            {view?.account?.name ? (
              <>
                {t("Signed in as")}{" "}
                <span className="font-medium text-foreground/80">{view.account.name}</span>
                {view.account.plan ? <span> · {view.account.plan}</span> : null}
              </>
            ) : (
              t("Signed in on this agent computer")
            )}
          </p>
        </div>
      ) : null}

      {notInstalled ? (
        <p className="text-[11px] leading-4 text-amber-700 dark:text-amber-300">
          {t("{tool} is not installed on this agent computer yet. Install it under Settings → CLI, then sign in here.", {
            tool,
          })}
        </p>
      ) : null}

      {status?.asleep && !view ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("The agent computer is asleep, so it cannot say whether {tool} is signed in. Checking wakes it.", { tool })}
        </p>
      ) : null}

      {running && session ? (
        <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
          <p className="text-[11px] font-medium text-muted-foreground">{t("What {tool} says", { tool })}</p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-foreground/80">
            {session.output || t("Starting…")}
          </pre>
          {link ? (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              nativeButton={false}
              render={<a href={link} target="_blank" rel="noopener noreferrer" />}
            >
              <ExternalLink className="size-3.5" />
              {t("Open the sign-in page")}
            </Button>
          ) : null}
          {session.takesCode && canManage ? (
            <div className="flex items-center gap-2">
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendCode();
                }}
                placeholder={t("Paste the code from the sign-in page")}
                type="password"
                autoComplete="off"
                className="h-8 font-mono text-xs"
              />
              <Button size="sm" onClick={() => void sendCode()} disabled={busy !== null || !code.trim()}>
                {busy === "input" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t("Send code")}
              </Button>
            </div>
          ) : (
            <p className="text-[11px] leading-4 text-muted-foreground">
              {t("Waiting for you to finish on {vendor}'s page…", { vendor })}
            </p>
          )}
        </div>
      ) : null}

      {!running && (session?.state === "failed" || session?.state === "cancelled") && !signedIn ? (
        <div className="space-y-2">
          <p className="text-[11px] leading-4 text-muted-foreground">
            {t("The sign-in did not finish. You can start it again.")}
          </p>
          {session.state === "failed" && session.output ? (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border bg-muted/20 p-3 font-mono text-[11px] leading-4 text-foreground/80">
              {session.output}
            </pre>
          ) : null}
        </div>
      ) : null}

      {/* Through t(): the reasons our own server gives have translations (an
          old agent computer, one that did not answer). A tool's own words
          have none and pass through as they are. */}
      {status?.signInError ? (
        <p className="text-[11px] leading-4 text-rose-700 dark:text-rose-300">{t(status.signInError)}</p>
      ) : null}
      {error ? <p className="line-clamp-3 text-[11px] text-rose-700 dark:text-rose-300">{t(error)}</p> : null}

      {!canManage ? (
        <p className="text-[11px] text-muted-foreground">
          {status?.ownerOnly
            ? t("Only the agent's owner can connect this agent.")
            : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
        </p>
      ) : (
        <div className="flex items-center gap-2">
          {running ? (
            <Button size="sm" variant="outline" onClick={() => void onAction("cancel")} disabled={busy !== null}>
              {busy === "cancel" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("Cancel")}
            </Button>
          ) : signedIn ? (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => void onAction("signout")}
              disabled={busy !== null}
              className="gap-1.5"
            >
              {busy === "signout" ? <Loader2 className="size-3.5 animate-spin" /> : <LogOut className="size-3.5" />}
              {t("Sign out")}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => void onAction("start")}
              disabled={busy !== null || notInstalled}
              className="gap-1.5"
            >
              {busy === "start" ? <Loader2 className="size-3.5 animate-spin" /> : <LogIn className="size-3.5" />}
              {session ? t("Start again") : unknown ? t("Check sign-in") : t("Sign in to {tool}", { tool })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
