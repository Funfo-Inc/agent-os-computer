"use client";
import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Archive, Loader2, Lock, MessageSquare } from "lucide-react";
import { GroupChatIcon } from "@/components/icons/emblems";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { buildFeedGroupUrl, updateShellUrl } from "@/components/shell/navigation";
import { useT } from "@/lib/i18n";
import { FeedResultRow, type FeedResultPage } from "./feed-search";
import { useFeedChannels, useUpdateFeedChannel } from "./feed-hooks";

export function FeedThreads() {
  const t = useT();
  const slug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const threads = useInfiniteQuery({
    queryKey: ["feed", "threads", slug],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      fetchJson<FeedResultPage>(
        `/api/feed/threads${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`,
        { signal },
      ),
    getNextPageParam: (page) => (page.has_more ? page.next_before : undefined),
    refetchInterval: 20_000,
  });
  const results = threads.data?.pages.flatMap((p) => p.results) ?? [];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b px-5">
        <MessageSquare className="size-5 text-muted-foreground" />
        <h1 className="font-semibold">{t("Threads")}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {threads.isLoading ? (
          <div className="flex justify-center p-10">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : threads.error ? (
          <div role="alert" className="p-8 text-center">
            <p className="text-sm">{t("Could not load threads.")}</p>
            <Button variant="ghost" onClick={() => void threads.refetch()}>
              {t("Retry")}
            </Button>
          </div>
        ) : results.length ? (
          <div className="mx-auto max-w-4xl">
            {results.map((result) => (
              <FeedResultRow
                key={result.message.id}
                result={result}
                onOpen={() =>
                  updateShellUrl(
                    `${buildFeedGroupUrl(slug, result.channel.id)}?feedThread=${result.message.id}`,
                  )
                }
              />
            ))}
          </div>
        ) : (
          <div className="mx-auto max-w-md px-6 py-16 text-center">
            <MessageSquare className="mx-auto mb-4 size-9 text-muted-foreground/50" />
            <h2 className="font-semibold">
              {t("Your conversations, together")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {t(
                "Replies to your messages and threads you join or are mentioned in will appear here.",
              )}
            </p>
          </div>
        )}
        {threads.hasNextPage && (
          <div className="p-4 text-center">
            <Button
              variant="ghost"
              disabled={threads.isFetchingNextPage}
              onClick={() => void threads.fetchNextPage()}
            >
              {t("Load more")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function FeedArchives() {
  const t = useT();
  const slug = useWorkspaceSlug();
  const { channels, loading, error, refresh } = useFeedChannels(true);
  const { updateChannel, updating } = useUpdateFeedChannel();
  const archived = channels.filter((c) => c.archived_at);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b px-5">
        <Archive className="size-5 text-muted-foreground" />
        <h1 className="font-semibold">{t("Archived groups")}</h1>
      </header>
      <div className="mx-auto w-full max-w-3xl overflow-auto p-5">
        {loading ? (
          <Loader2 className="mx-auto size-5 animate-spin" />
        ) : error ? (
          <Button variant="ghost" onClick={refresh}>
            {t("Could not load groups. Retry")}
          </Button>
        ) : !archived.length ? (
          <p className="p-10 text-center text-sm text-muted-foreground">
            {t("No archived groups")}
          </p>
        ) : (
          archived.map((c) => (
            <div key={c.id} className="flex items-center gap-3 border-b py-4">
              {c.visibility === "members" ? (
                <Lock className="size-5 shrink-0 text-muted-foreground" />
              ) : (
                <GroupChatIcon className="size-5 shrink-0 text-muted-foreground" />
              )}
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() =>
                  updateShellUrl(
                    `${buildFeedGroupUrl(slug, c.id)}?archived=1`,
                  )
                }
              >
                <span className="block truncate text-sm font-medium">
                  {c.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {c.purpose}
                </span>
              </button>
              {c.can_manage && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={updating}
                  onClick={async () => {
                    try {
                      await updateChannel({ channelId: c.id, archived: false });
                    } catch {
                      toast.error(t("Failed to update group."));
                    }
                  }}
                >
                  {t("Restore group")}
                </Button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
