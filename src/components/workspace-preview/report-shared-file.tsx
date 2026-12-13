"use client";

import * as React from "react";
import { Flag, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";

/**
 * "Report" on a public shared file (`/p/files/<id>`). Anyone who opened the
 * link may say what is wrong with it; the report goes to Agent OS
 * (`file_share_reports`), and we take the file down when it breaks the
 * Terms (`scripts/_share-takedown.mts`). No sign-in, no address asked.
 */
export function ReportSharedFileButton({ publicId }: { publicId: string }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [state, setState] = React.useState<"idle" | "sending" | "sent" | "error">("idle");
  const send = async () => {
    setState("sending");
    try {
      const response = await fetch(`/api/public/files/${encodeURIComponent(publicId)}/report`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason.trim() }),
      });
      setState(response.ok ? "sent" : "error");
    } catch { setState("error"); }
  };
  return <>
    <Button variant="ghost" className="size-11 shrink-0 rounded-full" aria-label={t("Report this file")} title={t("Report this file")}
      onClick={() => { setOpen(true); if (state !== "sent") setState("idle"); }}>
      <Flag aria-hidden className="size-4" />
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md p-6">
        <DialogTitle className="text-base font-semibold">{t("Report this file")}</DialogTitle>
        {state === "sent" ? <>
          <DialogDescription className="text-sm leading-6">{t("Thank you. We'll look at this file and take it down if it breaks our Terms.")}</DialogDescription>
          <div className="flex justify-end"><Button size="sm" onClick={() => setOpen(false)}>{t("Close")}</Button></div>
        </> : <>
          <DialogDescription className="text-sm leading-6">
            {t("Tell us what's wrong, for example malware, a fake sign-in page, or someone's private information.")}
          </DialogDescription>
          <textarea aria-label={t("What's wrong with this file?")} value={reason} maxLength={2000} rows={4}
            onChange={event => setReason(event.target.value)}
            className="w-full resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          {state === "error" && <p role="alert" className="text-xs text-destructive">{t("Could not send the report. Please try again.")}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t("Cancel")}</Button>
            <Button size="sm" onClick={() => void send()} disabled={state === "sending" || reason.trim().length === 0}>
              {state === "sending" && <Loader2 className="size-3.5 animate-spin" />}{t("Send report")}
            </Button>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
