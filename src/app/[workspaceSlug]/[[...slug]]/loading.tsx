import type * as React from "react";

import { MacWindowBand } from "@/components/shell/mac-window";
import { MAC_CHROME_PAGE, SIDEBAR_DEFAULT_WIDTH } from "@/components/shell/shell-frame";
import { cn } from "@/lib/utils";

/**
 * What a page shows while it loads: the shell's outline, drawn where the shell
 * draws itself (AppSidebar in shell-sidebar.tsx, ShellHeaderRow in
 * application-shell.tsx), so nothing moves when the shell replaces it. No
 * lines: the sidebar's tint marks its edge, and a thin inset line separates
 * the icon rail from the list.
 *
 * In the Mac app it says it draws the top of the window itself, as the shell
 * does, and leaves the strip for the window buttons over the sidebar.
 * Without that the window would put the page under a strip while it loads,
 * and take the strip away again when the shell comes.
 */
export default function WorkspaceRouteLoading() {
  return (
    <div
      {...MAC_CHROME_PAGE}
      aria-busy="true"
      className="flex h-svh min-h-0 overflow-hidden bg-background"
      style={{ "--sidebar-width": `${SIDEBAR_DEFAULT_WIDTH}px` } as React.CSSProperties}
    >
      <aside aria-hidden="true" className="hidden w-(--sidebar-width) shrink-0 flex-col bg-sidebar md:flex">
        <MacWindowBand className="hidden mac-app:block" />
        {/* The agent computer: brand mark and name. */}
        <div className="flex h-14 shrink-0 items-center gap-2 ps-[11px] mac-app:h-11">
          <Block className="size-[26px] rounded-full" />
          <Block className="h-3.5 w-24" />
        </div>
        <div className="flex min-h-0 flex-1">
          {/* The icon rail, and the account at its foot. */}
          <div className="flex w-12 shrink-0 flex-col items-center pt-2 pb-2.5">
            {Array.from({ length: 7 }).map((_, index) => (
              <div key={index} className="flex size-8 items-center justify-center">
                <Block className="size-4 rounded-[5px]" />
              </div>
            ))}
            <Block className="mt-auto size-7 rounded-full" />
          </div>
          <div className="my-2 -me-px border-s border-sidebar-border" />
          {/* The list: search, tabs, rows. */}
          <div className="min-w-0 flex-1 px-3 pt-2">
            <div className="flex items-center gap-1">
              <Block className="h-8 flex-1 rounded-lg" />
              <div className="flex size-8 items-center justify-center">
                <Block className="size-4 rounded-[5px]" />
              </div>
            </div>
            <div className="mt-4 flex h-7 items-center">
              <Block className="h-7 w-24 rounded-md" />
              <div className="ms-auto flex gap-[13px]">
                {[0, 1].map((index) => (
                  <div key={index} className="flex size-8 items-center justify-center">
                    <Block className="size-4 rounded-[5px]" />
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-12">
              {[64, 120, 88, 104, 72, 132, 96].map((width, index) => (
                <div key={index} className="flex h-9 items-center gap-[5px] ps-[7px]">
                  <Block className="size-[22px] rounded-full" />
                  <Block className="h-3 rounded" style={{ width }} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        {/* A Mac window too narrow for the sidebar keeps the strip here. */}
        <MacWindowBand className="hidden bg-background mac-app:max-md:block" />
        <div className="h-14 shrink-0" />
        <div className="min-h-0 flex-1 p-4">
          <div className="h-full rounded-2xl border bg-card" />
        </div>
      </main>
    </div>
  );
}

function Block({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cn("shrink-0 rounded-md bg-sidebar-accent", className)} style={style} />;
}
