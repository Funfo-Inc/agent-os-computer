"use client";

import * as React from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { DiscussionPanelButton } from "./discussion-panel-button";

export type ProjectAgentEntryOptions = {
  title?: string;
  /** Individual artifacts start in the sidebar and only need a toolbar opener. */
  sidebar?: boolean;
  suggestions?: readonly string[];
};

/** A landing slot for the very same composer the dock uses. */
export function ProjectAgentEntry({ title, sidebar, open, onOpen, hostRef, children }: ProjectAgentEntryOptions & {
  open: boolean;
  onOpen?: () => void;
  hostRef: React.RefCallback<HTMLDivElement>;
  children?: React.ReactNode;
}) {
  const t = useT();
  if (sidebar) return (
    <>
      {/* Park the same composer out of sight while closed, preserving its draft. */}
      <div ref={hostRef} hidden />
      {!open && onOpen && <DiscussionPanelButton onClick={onOpen} />}
    </>
  );
  return (
    <section aria-label={t("Chat with project agents")} className={cn("mx-auto w-full max-w-3xl px-4 py-6 text-center print:hidden md:py-8", open && "hidden")}>
      {!open && title && <h2 className="mb-5 text-xl font-semibold tracking-tight md:text-2xl">{title}</h2>}
      <div ref={hostRef} className={open ? "hidden" : "min-h-28"} />
      {!open && children}
    </section>
  );
}
