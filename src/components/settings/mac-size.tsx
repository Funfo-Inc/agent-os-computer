"use client";

import { Cpu, Loader2, RotateCcw } from "lucide-react";
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import {
  agentsMemoryGb,
  macShareGb,
  restartWaiting,
  sameSize,
  type LocalSizeAnswer,
  type LocalSizeStatus,
  type LocalVmSize,
} from "@/lib/local/size-status";
import { activeWorkTotal, type ActiveWork } from "@/lib/runtime/update-guard";
import { cn } from "@/lib/utils";

/**
 * Settings → Overview in the Mac app: how many of this Mac's processors and
 * how much of its memory the VM may use. The cloud's "Compute" card with
 * "Change size", for a VM on the person's own Mac
 * (`local/mac/vm/Sources/agentos-vm/Sizing.swift`).
 *
 * The size is a limit, not a reading of use, and only the VM's: the Mac app's
 * own window and Claude Code or Codex running in a folder picked on the Mac
 * (`CodingRuns.swift`) are outside it. The copy says so.
 *
 * A new size takes a restart: it is saved first, and the card offers the
 * restart until Agent OS runs at it. Only the agent computer's owner changes
 * it. Nothing is drawn where there is no size to change: the cloud,
 * `local/up.sh`, or a Mac app from before sizes could be chosen.
 */

const KEY = ["local-size"] as const;
/** While Agent OS restarts: how often to look whether it is back. */
const RESTART_POLL_MS = 2_000;

class RestartBlockedError extends Error {
  constructor(
    message: string,
    readonly activeWork: ActiveWork,
  ) {
    super(message);
  }
}

async function read(signal?: AbortSignal): Promise<LocalSizeAnswer> {
  const response = await fetch("/api/local/size", { signal, cache: "no-store" });
  const answer = (await response.json().catch(() => null)) as (LocalSizeAnswer & { error?: string }) | null;
  if (!response.ok || !answer) throw new Error(answer?.error ?? `The size answered ${response.status}`);
  return answer;
}

async function ask(body: Record<string, unknown>): Promise<LocalSizeAnswer> {
  const response = await fetch("/api/local/size", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => null)) as
    | (LocalSizeAnswer & { error?: string; activeWork?: ActiveWork | null })
    | null;
  if (response.status === 409 && answer?.activeWork) {
    throw new RestartBlockedError(answer.error ?? "Agents are working.", answer.activeWork);
  }
  if (!response.ok || !answer?.size) throw new Error(answer?.error ?? `The size answered ${response.status}`);
  return answer;
}

export function useMacSize() {
  const enabled = isLocalEdition();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: KEY, enabled, queryFn: ({ signal }) => read(signal), retry: false });
  const [pending, setPending] = React.useState<"choose" | "restart" | null>(null);
  const [restarting, setRestarting] = React.useState(false);
  const [blocked, setBlocked] = React.useState<ActiveWork | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const choose = React.useCallback(
    async (memoryGb: number): Promise<boolean> => {
      setPending("choose");
      setError(null);
      setBlocked(null);
      try {
        queryClient.setQueryData<LocalSizeAnswer>(KEY, await ask({ action: "choose", memoryGb }));
        return true;
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
        return false;
      } finally {
        setPending(null);
      }
    },
    [queryClient],
  );

  /** Resolves to false when agents are working and `force` was not given: the count is then in `blocked`. */
  const restart = React.useCallback(
    async (force: boolean): Promise<boolean> => {
      setPending("restart");
      setError(null);
      try {
        await ask({ action: "restart", force });
        setBlocked(null);
        setRestarting(true);
        return true;
      } catch (caught) {
        if (caught instanceof RestartBlockedError) {
          setBlocked(caught.activeWork);
          return false;
        }
        setError(caught instanceof Error ? caught.message : String(caught));
        return false;
      } finally {
        setPending(null);
      }
    },
    [],
  );

  useReloadAfterRestart(restarting);

  // What a restart would end: from the refusal when there was one, else from
  // the last read (counted only while a restart is waiting).
  const work = blocked ?? query.data?.activeWork ?? null;
  return {
    size: query.data?.size ?? null,
    canChange: query.data?.canChange ?? false,
    pending,
    restarting,
    /** Runs a restart would end right now. */
    running: work ? activeWorkTotal(work) : 0,
    error,
    choose,
    restart,
  };
}

export type MacSizeState = ReturnType<typeof useMacSize>;

/**
 * While Agent OS restarts this page has nothing behind it. Wait until it went
 * away and answers again, then load the page anew. The Mac app reloads its own
 * window too; this is for a browser tab.
 */
function useReloadAfterRestart(restarting: boolean) {
  React.useEffect(() => {
    if (!restarting) return;
    let wentAway = false;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const answer = await read();
        if (stopped) return;
        if (wentAway || (answer.size && !restartWaiting(answer.size))) window.location.reload();
      } catch {
        wentAway = true;
      }
    }, RESTART_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [restarting]);
}

/**
 * A size of the VM. Its processors are virtual: the Mac's own are shown with
 * "{cpus} CPUs · {memory} GB memory", on the card's "This Mac" row.
 */
function SizeLabel({ size }: { size: LocalVmSize }) {
  const t = useT();
  return <>{t("{cpus} virtual CPUs · {memory} GB memory", { cpus: size.cpus, memory: size.memoryGb })}</>;
}

/** The card. Draws nothing until there is a size to show. */
export function MacSizeCard({ state }: { state: MacSizeState }) {
  const t = useT();
  const [picking, setPicking] = React.useState(false);
  const { size, canChange } = state;
  if (!size) return null;
  const fixed = size.source === "flags";
  const onlyOne = size.options.length < 2;
  const waiting = restartWaiting(size);
  const disabledWhy = !canChange
    ? t("Only the owner can change the agent computer size.")
    : fixed
      ? t("This copy of Agent OS was started with a fixed size.")
      : onlyOne
        ? t("This Mac has {memory} GB of memory, so Agent OS runs at one size here.", { memory: size.mac.memoryGb })
        : undefined;

  return (
    <section className="min-w-0 rounded-xl border bg-card p-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Cpu className="size-4 text-muted-foreground" />
          {t("Agent computer size")}
        </h2>
        <Button
          size="xs"
          variant="ghost"
          disabled={Boolean(disabledWhy) || state.restarting}
          title={disabledWhy}
          onClick={() => setPicking(true)}
        >
          {t("Change size")}
        </Button>
      </div>
      {/* A limit the VM was given, not what it uses now; the Mac's own processors are real ones. */}
      <dl className="space-y-1.5">
        <div>
          <dt className="text-xs text-muted-foreground">{t("Configured limit")}</dt>
          <dd className="mt-0.5 text-xl font-medium tracking-tight tabular-nums">
            <SizeLabel size={size.running} />
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">{t("This Mac")}</dt>
          <dd className="tabular-nums">
            {t("{cpus} CPUs · {memory} GB memory", { cpus: size.mac.cpus, memory: size.mac.memoryGb })}
          </dd>
        </div>
      </dl>
      <p className="mt-2.5 text-xs leading-5 text-muted-foreground">
        {t("This is the limit for the virtual machine that runs your agents and their browsers, not a live usage reading. It doesn't limit the Agent OS app itself or Claude Code and Codex when they work in a folder you select on this Mac.")}
      </p>

      {state.restarting ? (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t("Restarting Agent OS… This page comes back by itself.")}
        </p>
      ) : waiting ? (
        <RestartPrompt state={state} size={size} />
      ) : null}
      {state.error && !picking ? <p role="alert" className="mt-3 break-words text-xs text-destructive">{state.error}</p> : null}

      {picking ? <MacSizeDialog state={state} size={size} onClose={() => setPicking(false)} /> : null}
    </section>
  );
}

function RestartPrompt({ state, size }: { state: MacSizeState; size: LocalSizeStatus }) {
  const t = useT();
  const busy = state.pending === "restart";
  return (
    <div className="mt-3 space-y-2 rounded-md bg-muted/50 px-3 py-2.5">
      <p className="text-xs leading-5">
        {t("Agent OS will use {size} after it restarts.", {
          size: t("{cpus} virtual CPUs · {memory} GB memory", { cpus: size.next.cpus, memory: size.next.memoryGb }),
        })}
      </p>
      {state.running > 0 ? (
        <p className="text-xs leading-5 text-amber-700 dark:text-amber-300">
          {t("{count} runs in progress", { count: state.running })}
          {". "}
          {t("Restarting ends every run in progress.")}
        </p>
      ) : null}
      {state.canChange ? (
        <Button type="button" size="xs" disabled={busy} onClick={() => void state.restart(state.running > 0)}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
          {state.running > 0 ? t("Restart anyway") : t("Restart now")}
        </Button>
      ) : null}
    </div>
  );
}

function MacSizeDialog({ state, size, onClose }: { state: MacSizeState; size: LocalSizeStatus; onClose: () => void }) {
  const t = useT();
  const [picked, setPicked] = React.useState<number>(size.next.memoryGb);
  const busy = state.pending !== null;
  const choice = size.options.find((option) => option.memoryGb === picked) ?? size.next;
  const changesNext = !sameSize(choice, size.next);
  const needsRestart = !sameSize(choice, size.running);

  const save = async (restartNow: boolean) => {
    if (changesNext && !(await state.choose(choice.memoryGb))) return;
    if (restartNow && needsRestart) {
      // Agents working: the card then says how many and offers "Restart anyway".
      await state.restart(false);
    }
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{t("Agent computer size")}</DialogTitle>
          <DialogDescription>
            {t("How much of this Mac the virtual machine that runs your agents and their browsers may use. More memory lets more agents and browsers work at once. Claude Code and Codex working in a folder you select on this Mac run outside the virtual machine, so this size doesn't limit them.")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div role="radiogroup" aria-label={t("Agent computer size")} className="flex flex-col gap-1.5">
            {size.options.map((option) => {
              const selected = option.memoryGb === picked;
              return (
                <button
                  key={option.memoryGb}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={busy}
                  onClick={() => setPicked(option.memoryGb)}
                  className={cn(
                    "flex items-baseline justify-between gap-3 rounded-md border p-2.5 text-left text-xs disabled:opacity-50",
                    selected ? "border-sidebar-primary bg-sidebar-primary/5" : "hover:bg-muted/40",
                  )}
                >
                  <span className="font-medium">
                    <SizeLabel size={option} />
                    {sameSize(option, size.running) ? (
                      <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                        {t("Current")}
                      </span>
                    ) : null}
                    {sameSize(option, size.standard) ? (
                      <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                        {t("Standard")}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t("Up to {memory} GB for agents", { memory: agentsMemoryGb(size, option) })}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 text-[11px] leading-4 text-muted-foreground">
            {t("You can allocate up to half of this Mac's memory ({memory} GB) to the virtual machine. The virtual machine keeps memory it has used until Agent OS restarts.", {
              memory: macShareGb(size),
            })}
          </p>
          {needsRestart ? (
            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
              {t("A new size takes a restart of about half a minute. Your chats, files and agents are kept; runs in progress end.")}
            </p>
          ) : null}
          {state.error ? <p role="alert" className="mt-2 break-words text-xs text-destructive">{state.error}</p> : null}
        </div>

        <DialogFooter>
          {needsRestart ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => void save(false)}>
                {t("Restart later")}
              </Button>
              <Button disabled={busy} onClick={() => void save(true)}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t("Save and restart")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={onClose}>
                {t("Cancel")}
              </Button>
              <Button disabled={busy || !changesNext} onClick={() => void save(false)}>
                {t("Save")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
