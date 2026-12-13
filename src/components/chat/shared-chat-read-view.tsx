"use client";

import { Eye, RefreshCw } from "lucide-react";
import * as React from "react";

import { LogTranscriptRow, type LogMessage } from "@/components/chat/transcript-log";
import type { ChatConversation } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Same window as the Run history: newest first, older ones on request. */
const PAGE_SIZE = 50;

type MessagesPage = { messages?: LogMessage[]; hasMore?: boolean };

type LoadError = "gone" | string;

function mergeById(older: LogMessage[], newer: LogMessage[]): LogMessage[] {
  const seen = new Set(newer.map((message) => message.id));
  return [...older.filter((message) => !seen.has(message.id)), ...newer];
}

/**
 * Another person's chat with an agent the caller owns, opened from the chat
 * page's Recents under "Share chat history" (docs/agent-sharing.md).
 *
 * Deliberately not the live chat view: there, approval, question and
 * sign-in cards answer for whoever is looking, and a composer sends. The
 * owner only reads, so this draws the same read-only transcript as the
 * agent's Run history — no composer, no cards, no attach to a live run —
 * and the server decides access again on every page (`history=1`).
 *
 * It refreshes when the row's last activity moves (the Recents poll) or on
 * the refresh button, so a chat that is still going catches up.
 */
export function SharedChatReadView({
  conversation,
  agentName,
}: {
  conversation: ChatConversation;
  agentName: string;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const sessionId = conversation.id;
  const person = conversation.historyStartedByName?.trim() || t("A member");

  const [older, setOlder] = React.useState<LogMessage[]>([]);
  const [latest, setLatest] = React.useState<LogMessage[]>([]);
  const latestRef = React.useRef<LogMessage[]>([]);
  const [nextPage, setNextPage] = React.useState(1);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [loadingEarlier, setLoadingEarlier] = React.useState(false);
  const [error, setError] = React.useState<LoadError | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const stickToBottomRef = React.useRef(true);
  const restoreFromBottomRef = React.useRef<number | null>(null);

  const fetchPage = React.useCallback(
    async (page: number, signal?: AbortSignal): Promise<MessagesPage> => {
      const res = await apiFetch(
        `/api/chat/sessions/${encodeURIComponent(sessionId)}/messages?limit=${PAGE_SIZE}&page=${page}&lazyAttachments=1&history=1`,
        { cache: "no-store", signal },
      );
      if (res.status === 403) throw new Error("gone");
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : `messages ${res.status}`);
      }
      return (await res.json()) as MessagesPage;
    },
    [apiFetch, sessionId],
  );

  // The newest window: on open, when the chat moves on, and on refresh.
  const lastActivity = conversation.lastMessageAt ?? null;
  React.useEffect(() => {
    const ctrl = new AbortController();
    setRefreshing(true);
    void (async () => {
      try {
        const body = await fetchPage(0, ctrl.signal);
        const messages = Array.isArray(body.messages) ? body.messages : [];
        // Rows that slid out of the newest window as the chat grew stay on
        // screen as older ones, so a refresh never shortens what was read.
        const kept = new Set(messages.map((message) => message.id));
        const slid = latestRef.current.filter((message) => !kept.has(message.id));
        if (slid.length > 0) setOlder((current) => mergeById(current, slid));
        latestRef.current = messages;
        setLatest(messages);
        setHasMore((prev) => prev || Boolean(body.hasMore));
        setError(null);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const message = err instanceof Error ? err.message : String(err);
        setError(message === "gone" ? "gone" : message);
      } finally {
        if (!ctrl.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
    return () => ctrl.abort();
  }, [fetchPage, lastActivity, refreshTick]);

  const loadEarlier = React.useCallback(async () => {
    if (loadingEarlier) return;
    setLoadingEarlier(true);
    const el = scrollRef.current;
    restoreFromBottomRef.current = el ? el.scrollHeight - el.scrollTop : null;
    try {
      const body = await fetchPage(nextPage);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      setOlder((current) => mergeById(messages, current));
      setHasMore(Boolean(body.hasMore));
      setNextPage((page) => page + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message === "gone" ? "gone" : message);
    } finally {
      setLoadingEarlier(false);
    }
  }, [fetchPage, loadingEarlier, nextPage]);

  const messages = React.useMemo(() => mergeById(older, latest), [latest, older]);

  // Land on the newest message, follow new ones while the reader is at the
  // bottom, and keep the reader's place when earlier messages load above.
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (restoreFromBottomRef.current !== null) {
      el.scrollTop = el.scrollHeight - restoreFromBottomRef.current;
      restoreFromBottomRef.current = null;
      return;
    }
    if (stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
        <Eye className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{conversation.title}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {t("{name}'s chat", { name: person })}
          </div>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 shrink-0 text-muted-foreground"
          aria-label={t("Refresh")}
          title={t("Refresh")}
          disabled={refreshing}
          onClick={() => setRefreshTick((tick) => tick + 1)}
        >
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
        </Button>
      </div>

      <div
        ref={scrollRef}
        className="chat-scrollbar min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
          const el = event.currentTarget;
          stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        <div className="mx-auto w-full max-w-3xl">
          {loading ? (
            <div className="space-y-3 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-3/4 rounded-md" />
              ))}
            </div>
          ) : error === "gone" ? (
            <div className="flex min-h-[240px] items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {t("This chat is no longer shared with you.")}
            </div>
          ) : error && messages.length === 0 ? (
            <div className="flex min-h-[240px] items-center justify-center p-6 text-center text-xs text-destructive">
              {error}
            </div>
          ) : messages.length === 0 ? (
            <div className="flex min-h-[240px] items-center justify-center p-6 text-center text-xs text-muted-foreground">
              {t("No messages in this conversation yet.")}
            </div>
          ) : (
            <div className="space-y-2.5 p-3">
              {hasMore ? (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 text-xs text-muted-foreground"
                    disabled={loadingEarlier}
                    onClick={() => void loadEarlier()}
                  >
                    <RefreshCw className={cn("size-3", loadingEarlier && "animate-spin")} />
                    {t("Load earlier messages")}
                  </Button>
                </div>
              ) : null}
              {messages.map((message) => (
                <LogTranscriptRow
                  key={message.id}
                  message={message}
                  agentName={agentName}
                  userName={person}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 p-3">
        <p
          role="note"
          className="mx-auto flex w-full max-w-3xl items-center justify-center gap-2 rounded-lg border border-sky-500/25 bg-sky-500/5 px-4 py-3 text-center text-xs text-muted-foreground"
        >
          <Eye className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden />
          {t("Read-only. They see a notice that you can read this chat.")}
        </p>
      </div>
    </div>
  );
}
