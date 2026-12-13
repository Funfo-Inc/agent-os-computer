"use client";

import { ExternalLink } from "lucide-react";
import * as React from "react";

import { AgentOsCloudMark } from "@/components/icons/agent-os-cloud-mark";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SITE_URL } from "@/lib/branding";
import { useT } from "@/lib/i18n";

/**
 * Sharing in the personal edition (the Mac app). Drive itself works there as
 * the person's own files (`local-drive.ts`). Sharing Drive folders between
 * people needs an Agent OS Cloud agent computer, so the two places that do it
 * show this notice instead:
 *
 * - the Sharing view inside Saved files
 *   and drawn blurred and out of reach under the notice (`LocalDriveGate`);
 * - a folder's "Share" action, which opens it as a dialog (`LocalShareDialog`).
 *
 * One file is different: Share on a file's preview or a visual in chat
 * (`ShareFileButton`) shares it free with a public link, through a free
 * Agent OS Cloud account the Mac links to (`MacSharePanel`).
 *
 * "Sign in" opens the cloud's sign-in page: the Mac app switches its window
 * to Agent OS Cloud for it (`go(to:)` in AppWindow.swift), and a browser opens
 * it in a new tab.
 */

const SIGN_IN_URL = `${SITE_URL}/login`;

const SIGN_IN_CLASS =
  "mt-5 inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function NoticeIcon() {
  return (
    <AgentOsCloudMark className="mx-auto size-11" />
  );
}

function SignInLink() {
  const t = useT();
  return (
    <a href={SIGN_IN_URL} target="_blank" rel="noreferrer" className={SIGN_IN_CLASS}>
      {t("Sign in")}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/**
 * The page is drawn blurred and out of reach under the notice. The blur is
 * light: the page stays recognizable, and cannot be read or used. The notice
 * sits over that page only: the rest of the app, and the way out, stay in
 * reach.
 */
export function LocalDriveGate({ children }: { children: React.ReactNode }) {
  const t = useT();
  const titleId = React.useId();
  const bodyId = React.useId();
  return (
    <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
      {/* `inert`: nothing under the notice can be clicked, focused or read aloud. */}
      <div inert aria-hidden="true" className="flex min-h-0 w-full min-w-0 flex-1 select-none flex-col overflow-hidden">
        {children}
      </div>
      <div className="absolute inset-0 z-10 flex items-center justify-center overflow-y-auto bg-background/45 p-4 backdrop-blur-[4px]">
        <div
          role="alertdialog"
          aria-labelledby={titleId}
          aria-describedby={bodyId}
          className="w-full max-w-md rounded-2xl border bg-card p-6 text-center shadow-xl"
        >
          <NoticeIcon />
          <h2 id={titleId} className="mt-4 text-lg font-semibold tracking-tight text-balance">
            {t("Cloud storage is part of Agent OS Cloud")}
          </h2>
          <p id={bodyId} className="mt-2 text-sm leading-6 text-muted-foreground text-pretty">
            {t("To keep files in the cloud and share them with other people, sign in to Agent OS Cloud.")}
          </p>
          <SignInLink />
        </div>
      </div>
    </div>
  );
}

/** The same notice as a dialog, for a folder's "Share" action. It closes like any dialog. */
export function LocalShareDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-6 text-center">
        <NoticeIcon />
        <DialogTitle className="mt-4 text-lg font-semibold tracking-tight text-balance">
          {t("Sharing is part of Agent OS Cloud")}
        </DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-6 text-pretty">
          {t("To share files with other people through Drive, sign in to Agent OS Cloud.")}
        </DialogDescription>
        <div>
          <SignInLink />
        </div>
      </DialogContent>
    </Dialog>
  );
}
