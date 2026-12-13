"use client";

import * as React from "react";

import { MacWindowBand } from "@/components/shell/mac-window";
import { cn } from "@/lib/utils";

export function WelcomeStep({ labelledBy, children }: { labelledBy: string; children: React.ReactNode }) {
  React.useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      className="fixed inset-0 z-50 flex flex-col bg-background"
    >
      {/* This covers the whole window, so in the Mac app it carries the strip
          for the window buttons itself, and the window moves by it. */}
      <MacWindowBand className="hidden mac-app:block" />
      {children}
    </div>
  );
}

/**
 * The scrolling part of a step. The narrow step (the names) is centered in the
 * window. The two wide steps start at the top instead: one of them is longer
 * than the window and the other is not, and centered, the header sat 80px
 * lower on the shorter one and jumped on Continue and Back.
 */
export function WelcomeContent({ wide = false, children }: { wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div
        className={cn(
          "mx-auto flex min-h-full w-full flex-col pb-6",
          wide ? "max-w-3xl justify-start px-4 pt-8 sm:px-6 sm:pt-12" : "max-w-[34rem] justify-center px-6 pt-12",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function WelcomeFooter({ children, error }: { children: React.ReactNode; error?: string | null }) {
  return (
    <footer className="shrink-0 border-t bg-background">
      <div className="mx-auto w-full max-w-[34rem] px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {error && (
          <p role="alert" className="mb-3 max-h-[20dvh] overflow-y-auto break-words text-xs leading-5 text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-4">{children}</div>
      </div>
    </footer>
  );
}
