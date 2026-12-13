"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { RuntimeCreateForm } from "@/components/runtime/runtime-create-form";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";

export function CreateComputerDialog({ open = true, onClose }: { open?: boolean; onClose?: () => void }) {
  const t = useT();
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const title = isLocalEdition() ? "Create agent computer" : "Create cloud computer";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || pending) return;
        if (onClose) onClose();
        else router.replace("/app");
      }}
    >
      <DialogContent aria-describedby={undefined} className="max-w-md overflow-hidden" showCloseButton={!pending}>
        <DialogHeader className="border-b bg-muted/30 px-5 py-4">
          <DialogTitle>{t(title)}</DialogTitle>
        </DialogHeader>
        <RuntimeCreateForm presentation="dialog" submitLabel="Create" onPendingChange={setPending} onSuccess={onClose} />
      </DialogContent>
    </Dialog>
  );
}
