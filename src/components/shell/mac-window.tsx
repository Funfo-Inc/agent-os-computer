"use client";

import { MAC_DRAG } from "@/components/shell/shell-frame";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

/**
 * The Mac app's window has no title bar: the page runs to the top edge, and
 * the three window buttons sit on it with Back, Forward and Reload beside
 * them (local/mac/AppWindow.swift, "Window top"). The app marks `<html>` with
 * `data-mac-app` and says how tall the strip for those buttons is in
 * `--mac-bar-height`. Everything here is drawn only then (the `mac-app:`
 * variant in globals.css), so a browser and the cloud show nothing of it.
 *
 * Two attributes are the whole contract with the app, `MAC_CHROME_PAGE` and
 * `MAC_DRAG` (shell-frame.ts, where the loading screen can read them too).
 */

/** An empty strip as tall as the window buttons, which moves the window. */
export function MacWindowBand({ className }: { className?: string }) {
  return <div aria-hidden {...MAC_DRAG} className={cn("h-(--mac-bar-height) shrink-0", className)} />;
}

/**
 * The strip above the page itself. The window buttons sit over the sidebar
 * while it is open, so the page needs no strip then and its header is the top
 * row. With the sidebar closed, or in a window too narrow for one, the
 * buttons would sit on the header, so the page starts under a strip.
 */
export function MacPageBand() {
  const { state } = useSidebar();
  return (
    <MacWindowBand
      className={cn("hidden bg-background", state === "expanded" ? "mac-app:max-md:block" : "mac-app:block")}
    />
  );
}
