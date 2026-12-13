"use client";

import { Loader2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/lib/i18n";
import {
  loopbackPort,
  memoryText,
  programFolderName,
  programKey,
  programLabel,
  readStopResult,
  runningFor,
  serversForChat,
  stopsInMinutes,
  type PreviewProgram,
  type RunningFor,
} from "@/lib/local/preview-programs";
import { cn } from "@/lib/utils";

/** A first press on Stop asks; the second, within this long, stops. */
const CONFIRM_MS = 4_000;
/** How long a row says why its Stop did nothing. */
const SAYS_FOR_MS = 8_000;
/** A server asked to stop is given this long to leave the list. */
const LEAVES_WITHIN_MS = 12_000;
/** How often the running times are worked out again. */
const CLOCK_MS = 30_000;

/** How a Stop ended when it did not stop the server, as the row says it. */
type NotStopped = "failed" | "unsupported" | "supervised" | "restarted";
/** `label`: the launchd job that keeps a server on the Mac running (`supervised`). */
type Stopping = { key: string; step: "confirm" | "stopping" | NotStopped; label?: string };

/** "2 h 7 min", as the row says how long a server has been running. Null when that is not known. */
export function runningForText(
  running: RunningFor | null,
  t: (key: string, values?: Record<string, string | number>) => string,
): string | null {
  if (!running) return null;
  if (running.days > 0) return t("{days} d {hours} h", { days: running.days, hours: running.hours });
  if (running.hours > 0) return t("{hours} h {minutes} min", { hours: running.hours, minutes: running.minutes });
  if (running.minutes > 0) return t("{count} min", { count: running.minutes });
  return t("just started");
}

/** "Not in use: stops in 23 min", for a server that stops by itself unless something uses it. Null otherwise. */
export function stopsInText(
  minutes: number | null,
  t: (key: string, values?: Record<string, string | number>) => string,
): string | null {
  if (minutes === null) return null;
  return minutes <= 1 ? t("Not in use: stops within a minute") : t("Not in use: stops in {count} min", { count: minutes });
}

/**
 * Whether it was stopped, and what to say when it was not: `unsupported` when
 * this Mac app or agent computer is too old to stop one; for a server on the
 * Mac, `supervised` when macOS keeps it running as a job (the Mac app sent it
 * nothing) and `restarted` when it ended and something started it again.
 * `request` sends the Stop: on the Mac to the app's own list, in the cloud to
 * the chat's.
 */
async function stopProgram(
  program: PreviewProgram,
  request: (program: PreviewProgram) => Promise<Response>,
): Promise<{ step: "stopped" | NotStopped; label?: string }> {
  const response = await request(program);
  if (!response.ok) return { step: "failed" };
  const answer = (await response.json().catch(() => null)) as { supported?: boolean } | null;
  const said = readStopResult(answer);
  if (said.stopped) return { step: "stopped" };
  if (answer?.supported === false) return { step: "unsupported" };
  if (said.reason === "supervised") return { step: "supervised", label: said.label };
  return { step: said.reason === "restarted" ? "restarted" : "failed" };
}

/**
 * The servers running now that this agent's browser can open: a small button
 * beside the address, with how many, and a menu with each one's port, tool,
 * folder and uptime, to preview it here or stop it. Servers this chat's work
 * started come first (`serversForChat`).
 *
 * It used to be a row per server above the browser, which took the page's
 * room: a coding agent's folder counts its git worktrees too, so servers
 * other work started there are listed as well (MacServers.swift), and three
 * of them took a fifth of the tab (2026-12-04).
 *
 * A server is never out of sight: the button shows while any runs, with the
 * count, each row says the memory it holds, and Stop is one press and a
 * confirmation away. One an agent started also stops by itself once nothing
 * has used it for an hour (a page open on it counts, so a preview somebody is
 * looking at stays); its row says when, while nothing uses it
 * (apps/mastra-runtime/src/preview-idle-stop.ts, and on the Mac
 * local/mac/vm, MacServers.swift). Quitting the Mac app also stops the ones a
 * coding run started.
 *
 * Preview goes there in the agent's browser, the one this tab shows, where a
 * server on the Mac answers at the same `localhost` address
 * (apps/mastra-runtime/src/browser-loopback.ts).
 */
export function RunningServersButton({
  programs,
  agentSlug,
  threadId,
  pageUrl,
  canOpen,
  onOpen,
  stopVia,
  onStopped,
}: {
  programs: PreviewProgram[];
  /** The agent this chat is with: another agent's program says whose it is. */
  agentSlug: string;
  /** This chat: the servers its work started are listed first. */
  threadId: string | null;
  /** The page the agent's browser is at, to mark the server it shows. */
  pageUrl: string;
  /** The agent's browser can be sent somewhere now. */
  canOpen: boolean;
  onOpen(address: string): void;
  /** Sends Stop for a row: where to depends on the edition. */
  stopVia(program: PreviewProgram): Promise<Response>;
  /** A server was asked to stop: the list should be read again. */
  onStopped(): void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  /** Preview closed the menu: the keys stay with the page it went to, not the button. */
  const toPage = React.useRef(false);
  const [now, setNow] = React.useState(() => Date.now());
  const [stopping, setStopping] = React.useState<Stopping | null>(null);
  const timer = React.useRef<number | undefined>(undefined);

  React.useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => window.clearInterval(clock);
  }, []);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  /** Sets what a row's Stop shows, and what it goes back to when nothing follows. */
  const show = (next: Stopping | null, thenAfter?: { ms: number; step: Stopping["step"] | null }) => {
    window.clearTimeout(timer.current);
    setStopping(next);
    if (!next || !thenAfter) return;
    timer.current = window.setTimeout(() => {
      setStopping(thenAfter.step ? { key: next.key, step: thenAfter.step } : null);
      if (thenAfter.step === "failed") timer.current = window.setTimeout(() => setStopping(null), SAYS_FOR_MS);
    }, thenAfter.ms);
  };

  const press = (program: PreviewProgram) => {
    const key = programKey(program);
    if (stopping?.key === key && stopping.step === "stopping") return;
    if (stopping?.key !== key || stopping.step !== "confirm") {
      show({ key, step: "confirm" }, { ms: CONFIRM_MS, step: null });
      return;
    }
    // Still listed after a while: it did not stop.
    show({ key, step: "stopping" }, { ms: LEAVES_WITHIN_MS, step: "failed" });
    void stopProgram(program, stopVia)
      .catch(() => ({ step: "failed" as const, label: undefined }))
      .then((outcome) => {
        // What macOS keeps running stays said: there is a command to copy.
        if (outcome.step === "supervised") show({ key, step: "supervised", label: outcome.label });
        else if (outcome.step !== "stopped") show({ key, step: outcome.step }, { ms: SAYS_FOR_MS, step: null });
        onStopped();
      });
  };

  // The row it was about is gone (it stopped): nothing left to say about it.
  if (stopping && !programs.some((program) => programKey(program) === stopping.key)) setStopping(null);

  if (programs.length === 0) return null;

  const { thisChat, others } = serversForChat(programs, threadId);
  const showing = loopbackPort(pageUrl);
  const label = t("Dev servers running: {count}", { count: programs.length });

  const row = (program: PreviewProgram) => {
    const key = programKey(program);
    const address = `http://localhost:${program.port}`;
    const step = stopping?.key === key ? stopping.step : null;
    const job = stopping?.key === key && step === "supervised" ? stopping.label : undefined;
    const notStopped =
      step === "failed"
        ? t("It is still running. Try Stop again.")
        : step === "restarted"
          ? t("It stopped, and something on your Mac started it again. Stop what keeps it running first.")
          : step === "supervised"
            ? t("macOS keeps this server running as a background job, so Stop cannot end it.")
            : step === "unsupported"
              ? program.onMac
                ? t("Stopping a server on your Mac needs the newest Agent OS app.")
                : t("Stopping it here needs a newer agent computer.")
              : null;
    const memory = memoryText(program.memoryBytes);
    const what = [
      programLabel(program),
      programFolderName(program),
      program.agentSlug !== agentSlug ? program.agentName : null,
      runningForText(runningFor(program.startedAt, now), t),
      memory ? t("{size} memory", { size: memory }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const stopsIn = step === null ? stopsInText(stopsInMinutes(program.idleStopAt, now), t) : null;
    return (
      <li key={key} data-server-port={program.port} className="rounded-md px-2 py-1.5 text-xs">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", step === "stopping" ? "bg-muted-foreground/50" : "bg-emerald-500")}
          />
          <span className="whitespace-nowrap font-medium tabular-nums" title={address}>
            {t("Port {port}", { port: program.port })}
          </span>
          {program.port === showing ? (
            <span className="whitespace-nowrap rounded bg-muted px-1 py-px text-[10px] text-muted-foreground">{t("Showing")}</span>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-6 shrink-0 px-2 text-xs"
              disabled={!canOpen || step === "stopping"}
              title={t("Preview this server in the Browser tab")}
              onClick={() => {
                toPage.current = true;
                setOpen(false);
                onOpen(address);
              }}
            >
              {t("Preview")}
            </Button>
            <Button
              variant={step === "confirm" ? "destructive" : "ghost"}
              size="sm"
              className={cn("h-6 shrink-0 gap-1 px-2 text-xs", step === "confirm" ? "" : "text-muted-foreground")}
              disabled={step === "stopping"}
              title={step === "confirm" ? t("Press again to stop this server") : t("Stop this server")}
              onClick={() => press(program)}
            >
              {step === "stopping" ? <Loader2 className="size-3 animate-spin" /> : null}
              {step === "stopping" ? t("Stopping…") : step === "confirm" ? t("Stop it?") : t("Stop")}
            </Button>
          </div>
        </div>
        <p className="mt-0.5 truncate pl-3.5 text-muted-foreground" title={program.cwd ?? program.command}>
          {what}
        </p>
        {stopsIn ? (
          <p
            className="mt-0.5 truncate pl-3.5 text-muted-foreground"
            title={t("A server nothing has used for an hour stops by itself. A page open on it counts as use.")}
          >
            {stopsIn}
          </p>
        ) : null}
        {notStopped ? (
          <div role="status" className="mt-0.5 pl-3.5 text-amber-700 dark:text-amber-400">
            <p>{notStopped}</p>
            {job ? (
              <>
                <p>{t("To end it, run this in Terminal:")}</p>
                <code className="mt-0.5 block select-all break-all rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                  launchctl remove {job}
                </code>
              </>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  const group = (title: string, list: PreviewProgram[]) => (
    <section key={title}>
      <h3 className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">{title}</h3>
      <ul aria-label={title}>{list.map(row)}</ul>
    </section>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 gap-1.5 px-2 text-xs tabular-nums text-muted-foreground"
            aria-label={label}
            title={label}
          />
        }
      >
        <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
        {programs.length}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        className="max-h-[min(22rem,var(--available-height))] w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto p-1"
        // Opened with a click, no button inside is picked for Enter: the first may be a Stop.
        initialFocus={(how) => how === "keyboard"}
        finalFocus={() => {
          const back = !toPage.current;
          toPage.current = false;
          return back;
        }}
      >
        {thisChat.length > 0 && others.length > 0
          ? [group(t("From this chat"), thisChat), group(t("Other servers"), others)]
          : group(t("Servers running now"), thisChat.length > 0 ? thisChat : others)}
      </PopoverContent>
    </Popover>
  );
}
