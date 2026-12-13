"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";
import {
  MAC_CLOUD_FIRST_PAGE,
  macPlace,
  macWindowsAvailable,
  readMacCloudComputers,
  readMacLocalComputers,
  showMacPlace,
  type MacCloudComputerList,
  type MacLocalComputerList,
  type MacPlace,
} from "@/lib/mac-app";

const noChange = () => () => {};

/**
 * Which copy this page is in the Mac app's window (This Mac or Agent OS
 * Cloud), or null outside a window that switches between them. Null on the
 * server and on the first render, so the page hydrates the same everywhere.
 */
export function useMacPlace(): MacPlace | null {
  return React.useSyncExternalStore(noChange, macPlace, () => null);
}

/** Re-read on each open, including after an account or membership change. */
export function useMacCloudComputers(open: boolean) {
  const [list, setList] = React.useState<MacCloudComputerList | null>(null);
  React.useEffect(() => {
    if (!open) {
      setList(null);
      return;
    }
    let current = true;
    void readMacCloudComputers().then((result) => {
      if (current) setList(result);
    });
    return () => { current = false; };
  }, [open]);
  return list;
}

/** What the window last said of this Mac's computers: shown while it is asked again. */
let lastMacComputers: MacLocalComputerList | null = null;

/**
 * This Mac's agent computers, for the cloud's menu in the Mac app's window.
 * Asked again on each open, since this Mac's copy starts and stops. The last
 * answer stays on screen meanwhile, so the rows do not blink.
 */
export function useMacLocalComputers(open: boolean) {
  const [list, setList] = React.useState<MacLocalComputerList | null>(lastMacComputers);
  React.useEffect(() => {
    if (!open) return;
    let current = true;
    void readMacLocalComputers().then((result) => {
      lastMacComputers = result;
      if (current) setList(result);
    });
    return () => { current = false; };
  }, [open]);
  return list;
}

/** Whether the Mac app opens another window beside this one (`openMacWindow`). */
export function useMacWindows(): boolean {
  return React.useSyncExternalStore(noChange, macWindowsAvailable, () => false);
}

/**
 * The landing page reached by a link inside Agent OS Cloud in the Mac app's
 * window: a script React adds to a page it is already showing does not run,
 * so this sends the window on instead (`MAC_CLOUD_LEAVES_LANDING`).
 */
export function MacCloudLeavesLanding() {
  React.useEffect(() => {
    if (macPlace() === "cloud") window.location.replace(MAC_CLOUD_FIRST_PAGE);
  }, []);
  return null;
}

export function MacCloudSignInNote() {
  const t = useT();
  if (useMacPlace() !== "cloud") return null;
  return (
    <div className="space-y-2 text-center text-xs text-muted-foreground">
      <p className="text-balance">
        {t("Type the code from the email here. The link in the email signs in your browser, not this app.")}
      </p>
      <button
        type="button"
        onClick={() => showMacPlace("mac", { leave: true })}
        className="underline underline-offset-2 transition-colors hover:text-foreground"
      >
        {t("Use Agent OS on this Mac instead")}
      </button>
    </div>
  );
}
