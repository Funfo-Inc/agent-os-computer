"use client";
import { useT } from "@/lib/i18n";

/** Old inbox links remain readable, but never expose a resume action. */
export function PendingApprovalsInbox(_props: { onOpenConversation: (id: string) => void }) {
  const t = useT();
  return <p className="p-8 text-center text-sm text-muted-foreground">{t("Approval pauses have been retired. Reply in the conversation to continue.")}</p>;
}
