"use client";

import { ArrowUp } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Shared composer layout. Hosts supply their editor and recipient behavior. */
export function ComposerCard({
  children, attachments, status, tools, actions, compact = true, className,
}: {
  children: ReactNode;
  attachments?: ReactNode;
  status?: ReactNode;
  tools: ReactNode;
  actions: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cn(
      "@container/composer relative rounded-xl border bg-background shadow-sm focus-within:ring-2 focus-within:ring-ring/30",
      compact && "rounded-[10px] shadow-[0_2px_6px_#00000004] focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground",
      className,
    )}>
      {children}
      {attachments}
      <div className="mx-2 mb-1 flex min-w-0 flex-wrap items-center gap-1 border-b border-border/50 pb-1 empty:hidden" data-slot="composer-status">{status}</div>
      <div className="flex items-center justify-between gap-2 px-2 pb-2">
        <div className="flex shrink-0 items-center gap-1">{tools}</div>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">{actions}</div>
      </div>
    </div>
  );
}

/**
 * The square button at the composer's right edge. Accent by default: it sends
 * the draft (now, or next). `quiet` is for Stop, which acts on the reply
 * instead: an outline around a red square, so it never reads as a second send
 * button beside Send next, and looks the same whether or not a draft is
 * waiting.
 */
export function ComposerSendButton({
  children,
  className,
  quiet = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { quiet?: boolean }) {
  return (
    <Button
      {...props}
      type="button"
      variant={quiet ? "outline" : "default"}
      size="sm"
      className={cn("size-11 rounded-lg p-0 @min-[480px]/composer:size-7 @min-[480px]/composer:rounded-md [@media(pointer:coarse)]:size-11", className)}
    >
      {children ?? <ArrowUp className="size-4" />}
    </Button>
  );
}
