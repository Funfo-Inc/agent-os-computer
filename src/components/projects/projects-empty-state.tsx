"use client";

import { ArrowUpLeft, CalendarDays, FolderPlus, NotebookPen, Table2 } from "lucide-react";
import type { ReactNode } from "react";

import { ProjectsIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const starters = [
  {
    title: "Plan an event",
    detail: "Schedule and checklist",
    prompt: "Help me plan an event. Ask me about the date and audience, then help me build a schedule and checklist.",
    icon: CalendarDays,
    color: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  },
  {
    title: "Track requests",
    detail: "Owners and progress",
    prompt: "Help me build a table to track requests, who owns each one, and its status.",
    icon: Table2,
    color: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
  },
  {
    title: "Collect ideas",
    detail: "Notes grouped by theme",
    prompt: "Help me organize my ideas into project pages. Ask me about my notes and suggest themes to group them by.",
    icon: NotebookPen,
    color: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  },
] as const;

export function ProjectStarters({ insert, disabled }: { insert: (text: string) => void; disabled: boolean }) {
  const t = useT();
  return (
    <div className="mt-3 grid gap-2 @lg/agent:grid-cols-3">
      {starters.map(({ title, detail, prompt, icon: Icon, color }) => (
        <button
          key={title}
          type="button"
          disabled={disabled}
          onClick={() => insert(t(prompt))}
          className="group flex min-w-0 items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left transition-colors hover:border-foreground/25 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 @lg/agent:relative @lg/agent:flex-col @lg/agent:items-start"
        >
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", color)}>
            <Icon aria-hidden className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium">{t(title)}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{t(detail)}</span>
          </span>
          <ArrowUpLeft aria-hidden className="ml-auto size-3.5 shrink-0 text-muted-foreground/60 group-hover:text-foreground @lg/agent:absolute @lg/agent:top-3.5 @lg/agent:right-3.5" />
        </button>
      ))}
    </div>
  );
}

export function ProjectsEmptyState({ inlineChat, onCreate, children }: {
  inlineChat: boolean;
  onCreate: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <section aria-labelledby="first-project-title" className="mx-auto flex w-full max-w-[44rem] flex-col items-center pb-10 pt-4 text-center @lg/agent:px-4 @lg/agent:pt-[clamp(2rem,7vh,5rem)]">
      <div aria-hidden className="relative isolate mb-4 grid h-24 w-64 max-w-full place-items-center @lg/agent:h-28">
        <div className="absolute -inset-x-4 -inset-y-2 -z-10 bg-[radial-gradient(circle,var(--border)_1px,transparent_1.2px)] bg-size-[10px_10px] mask-[radial-gradient(ellipse,black_25%,transparent_72%)]" />
        <span className="grid size-16 place-items-center rounded-2xl border bg-card text-card-foreground shadow-sm @lg/agent:size-20">
          <ProjectsIcon className="size-10 @lg/agent:size-12" />
        </span>
      </div>
      <h2 id="first-project-title" className="text-balance text-2xl font-semibold tracking-tight @lg/agent:text-3xl">
        {t("Start your first project")}
      </h2>
      <p className="mt-2 max-w-lg text-balance text-sm leading-relaxed text-muted-foreground">
        {t(inlineChat
          ? "Describe your idea to your Project Manager, or choose an example."
          : "Keep your pages, tables, and dashboards together in a project.")}
      </p>
      {children}
      <Button
        type="button"
        variant={inlineChat ? "ghost" : "outline"}
        onClick={onCreate}
        className={cn("mt-5", inlineChat && "text-muted-foreground")}
      >
        <FolderPlus aria-hidden />
        {t("Create a blank project")}
      </Button>
    </section>
  );
}
