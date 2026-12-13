"use client";

import { Check, Loader2, MessageCircle } from "lucide-react";
import Image from "next/image";
import { useContext, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";

import { ChatComposerContext } from "./chat-composer-context";
import { CopilotRunStateContext } from "./run-state-context";
import { useOpenAgentThread, useStartAgentChat } from "./use-start-agent-chat";
import { projectUrl } from "@/components/projects/project-paths";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConnectionStatusDot } from "./connection-status-dot";
import { dashboardSetupOptions, setupKickoff, type SetupProgress, type SetupStepStatus } from "@/lib/specialists/dashboard-setup";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n/context";
import type { SpecialistSetup } from "@/lib/specialists/types";

const chip =
  "inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11";

type ChecklistStep = { id: string; title: string; hint: string; status: SetupStepStatus | "unrecorded" };

type SetupStatus = {
  started: boolean;
  projectId: string | null;
  page: string;
  steps?: SetupProgress | null;
  stepsUnavailable?: boolean;
};

export function SpecialistSetupChip({
  agentSlug,
  setup,
  disabled,
  onBusyChange,
}: {
  agentSlug: string;
  setup: SpecialistSetup;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const dashboard = dashboardSetupOptions(setup);
  const api = useWorkspaceApi();
  const workspace = useWorkspaceSlug();
  const member = useWorkspaceFetchContext()?.viewerUserId;
  const { t, locale } = useLocale();
  const { startChat } = useStartAgentChat();
  const open = useOpenAgentThread();
  const sendInCurrentThread = useContext(ChatComposerContext);
  const currentThread = useContext(CopilotRunStateContext).sessionId;
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const heading = useId();
  const url = "/api/specialist-setup?agent=" + encodeURIComponent(agentSlug);
  const client = useQueryClient();
  const scope = ["specialist-setup", workspace, member, agentSlug];
  const state = useQuery<SetupStatus>({
    queryKey: [...scope, expanded],
    placeholderData: () => client.getQueryData<SetupStatus>([...scope, !expanded]),
    enabled: Boolean(dashboard),
    queryFn: async ({ signal }) => {
      const response = await api(expanded ? url + "&steps=1" : url, { signal });
      if (!response.ok) throw new Error(t("Could not load specialist setup."));
      return (await response.json()) as SetupStatus;
    },
    refetchInterval: expanded ? 10_000 : 30_000,
  });
  const progress = state.isError ? undefined : state.data;
  const ready = Boolean(progress?.projectId);

  async function openSetup(stepTitle?: string) {
    if (lock.current) return;
    lock.current = true;
    onBusyChange?.(true);
    setBusy(true);
    try {
      const response = await api(
        "/api/chat/sessions/latest?surface=specialist-setup&agent=" + encodeURIComponent(agentSlug),
      );
      if (!response.ok) throw new Error(t("Could not load specialist setup."));
      const { sessionId } = await response.json();
      const topic = stepTitle && t("Can we talk about the “{step}” setup step?", { step: stepTitle });
      if (sessionId && topic && sessionId === currentThread && sendInCurrentThread) {
        setExpanded(false);
        await sendInCurrentThread(topic, { keepDraft: true });
      } else {
        if (sessionId && !topic) {
          open(agentSlug, sessionId);
        } else {
          const kickoff = sessionId ? undefined : setupKickoff(setup, locale);
          const prompt = [kickoff, topic].filter(Boolean).join("\n\n");
          await startChat(agentSlug, prompt, { sessionId: sessionId ?? undefined, surface: "specialist-setup" });
        }
        setExpanded(false);
      }
      if (dashboard) void client.invalidateQueries({ queryKey: scope });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("Could not load specialist setup."));
    } finally {
      lock.current = false;
      onBusyChange?.(false);
      setBusy(false);
    }
  }
  if (!dashboard) {
    return (
      <button type="button" disabled={disabled || busy} onClick={() => void openSetup()} className={chip}>
        <Image src="/images/agent-os-mark.svg" alt="" width={16} height={16} className="size-4" />
        {t("Setup")}
      </button>
    );
  }

  const started = Boolean(progress?.started);
  const statusLabel = ready ? t("Setup complete") : started ? t("Setup in progress") : t("Setup needed");
  const action = ready ? t("Edit setup") : started ? t("Continue setup") : t("Open setup chat");
  const steps: ChecklistStep[] = [
    ...(dashboard.steps ?? []).map(
      ({ id, title, hint }): ChecklistStep => ({
        id: "step-" + id,
        title: title[locale],
        hint: hint[locale],
        status: ready ? "completed" : (progress?.steps?.[id] ?? (started ? "unrecorded" : "pending")),
      }),
    ),
    {
      id: "published-dashboard",
      title: t(dashboard.dashboardTitle ?? "Dashboard"),
      hint: t(dashboard.dashboardHint ?? "Your Project Manager prepares the dashboard in your Project."),
      status: ready ? "completed" : "pending",
    },
  ];
  const completed = steps.filter((step) => step.status === "completed").length;
  const showCount = !dashboard.steps?.length || ready || !started || Boolean(progress?.steps);
  return (
    <Popover open={expanded} onOpenChange={setExpanded}>
      <PopoverTrigger
        className={chip}
        aria-description={progress ? statusLabel : undefined}
        title={progress ? statusLabel : undefined}
      >
        {progress && <ConnectionStatusDot connected={ready} />}
        <Image src="/images/agent-os-mark.svg" alt="" width={16} height={16} className="size-4" />
        {t("Setup")}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-labelledby={heading}
        className="w-[23rem] max-h-(--available-height) max-w-[calc(100vw-1.5rem)] overflow-y-auto p-0"
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <h3 id={heading} className="text-sm font-medium">
            {t(dashboard.heading ?? "Dashboard setup")}
          </h3>
          {progress && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {showCount ? t("{n} of {total} complete", { n: completed, total: steps.length }) : statusLabel}
            </span>
          )}
        </div>
        {progress ? (
          <ol className="px-2 py-2">
            {steps.map((step) => (
              <SetupStep
                key={step.id}
                step={step}
                disabled={disabled || busy}
                onDiscuss={() => void openSetup(step.title)}
              />
            ))}
          </ol>
        ) : (
          <p role="status" className="px-4 py-3 text-xs text-muted-foreground">
            {state.isError ? t("Could not load specialist setup.") : t("Loading…")}
          </p>
        )}
        <div className="space-y-2 border-t px-4 py-3">
          {progress?.stepsUnavailable && (
            <p role="status" className="text-xs text-muted-foreground">
              {t("Step updates are temporarily unavailable.")}
            </p>
          )}
          {dashboard.note && <p className="text-xs text-muted-foreground">{t(dashboard.note)}</p>}
          <div className="flex flex-wrap gap-2">
            {progress?.projectId && (
              <a
                className={buttonVariants({ size: "sm" })}
                href={projectUrl(workspace, progress.projectId, "pages", progress.page)}
              >
                {t("Open dashboard")}
              </a>
            )}
            <Button
              type="button"
              size="sm"
              variant={ready ? "outline" : "default"}
              disabled={disabled || busy}
              onClick={() => void openSetup()}
            >
              {busy && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
              {action}
            </Button>
            {(state.isError || progress?.stepsUnavailable) && (
              <Button type="button" size="sm" variant="ghost" onClick={() => void state.refetch()}>
                {t("Retry")}
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SetupStep({
  step: { status, title, hint },
  disabled,
  onDiscuss,
}: {
  step: ChecklistStep;
  disabled?: boolean;
  onDiscuss: () => void;
}) {
  const { t } = useLocale();
  const description = useId();
  const done = status === "completed";
  const active = status === "in_progress";
  const statusText = done ? t("Completed") : active ? t("In progress") : status === "unrecorded" ? t("No update yet") : t("Pending");
  const label = t("Discuss {step} with the agent", { step: title });
  return (
    <li>
      <button
        type="button"
        disabled={disabled}
        onClick={onDiscuss}
        aria-label={label}
        aria-describedby={description}
        title={label}
        className="group flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-start hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
      >
        <span
          aria-hidden="true"
          className={
            done
              ? "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-emerald-600 text-white dark:bg-emerald-400 dark:text-black"
              : active
                ? "mt-0.5 size-4 shrink-0 rounded-full border-[4px] border-orange-500"
                : "mt-0.5 size-4 shrink-0 rounded-full border border-muted-foreground/50"
          }
        >
          {done && <Check className="size-3" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="text-sm font-medium">{title}</span>
          <span id={description}>
            <span className={active ? "ml-2 text-xs text-muted-foreground" : "sr-only"}>{statusText}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{hint}</span>
          </span>
        </span>
        <MessageCircle aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground" />
      </button>
    </li>
  );
}
