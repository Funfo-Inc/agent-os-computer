"use client";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** A transient page state, never a message in the conversation. */
export function AgentComputerStarting({ className }: { className?: string }) {
  const t = useT();

  return (
    <div className={cn("flex items-center justify-center px-6 py-8", className)}>
      <div role="status" aria-live="polite" aria-atomic="true" className="flex max-w-sm flex-col items-center text-center">
        <div aria-hidden="true" className="relative mb-6 flex size-20 items-center justify-center">
          <span className="absolute inset-1 opacity-15">
            <span className="agent-os-progress-fill absolute inset-0 rounded-full blur-xl motion-safe:animate-agent-os-mark-halo" />
          </span>
          <BrandMark px={48} title="" className="relative size-12 motion-safe:animate-agent-os-agent-bob" />
        </div>
        <h2 className="text-balance text-base font-medium tracking-tight text-foreground">
          {t("Starting your agent computer")}
        </h2>
        <p className="mt-2 max-w-xs text-balance text-sm leading-6 text-muted-foreground">
          {t("Your conversation will load automatically when it's ready.")}
        </p>
        <div aria-hidden="true" className="relative mt-6 h-1 w-28 overflow-hidden rounded-full bg-muted">
          <span className="agent-os-progress-fill absolute inset-y-0 left-0 w-1/4 rounded-full motion-safe:animate-progress-sweep motion-safe:[animation-duration:2.4s] motion-reduce:left-3/8" />
        </div>
      </div>
    </div>
  );
}
