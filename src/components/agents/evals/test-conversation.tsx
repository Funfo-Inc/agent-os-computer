"use client";

import * as React from "react";
import { Loader2, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function TestConversation({
  agentSlug,
  runId,
  threadId,
}: {
  agentSlug: string;
  runId: string;
  threadId: string;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [open, setOpen] = React.useState(false);
  const [messages, setMessages] = React.useState<
    { role: "user" | "assistant"; text: string }[] | null
  >(null);
  const [hasMore, setHasMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    setMessages(null);
    setError(null);
    void (async () => {
      try {
        const response = await apiFetch(
          `/api/agents/${encodeURIComponent(agentSlug)}/evals/runs/${encodeURIComponent(runId)}/conversation/${encodeURIComponent(threadId)}`,
          { signal: ctrl.signal },
        );
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error ?? "Could not load results.");
        if (!ctrl.signal.aborted) {
          setMessages(data.messages);
          setHasMore(data.has_more === true);
        }
      } catch (err) {
        if (!ctrl.signal.aborted)
          setError(
            err instanceof Error ? err.message : "Could not load results.",
          );
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, agentSlug, runId, threadId, open]);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        onClick={() => setOpen(true)}
      >
        <MessagesSquare className="size-3.5" />
        {t("View test conversation")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Test conversation")}</DialogTitle>
            <DialogDescription>
              {t(
                "The messages from this try. Test conversations are kept for 14 days.",
              )}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {t(error)}
            </p>
          ) : messages === null ? (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" />
              {t("Loading results…")}
            </p>
          ) : !messages.length ? (
            <p className="text-sm text-muted-foreground">
              {t(
                "This test conversation is no longer available. Saved excerpts are kept.",
              )}
            </p>
          ) : (
            <div className="space-y-4">
              {messages.map((message, i) => (
                <article
                  key={i}
                  className={cn(
                    "rounded-xl border p-4",
                    message.role === "user" ? "bg-muted/40" : "bg-card",
                  )}
                >
                  <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                    {t(
                      message.role === "user" ? "Test message" : "Agent reply",
                    )}
                  </h3>
                  <p className="whitespace-pre-wrap break-words text-sm leading-6">
                    {message.text}
                  </p>
                </article>
              ))}
            </div>
          )}
          {hasMore && (
            <p className="text-xs text-muted-foreground">
              {t(
                "Showing up to 200 messages. Ask your Agent Manager to read the rest.",
              )}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
