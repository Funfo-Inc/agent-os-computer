"use client";

import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Loader2, Lock, Search, X } from "lucide-react";
import { GroupChatIcon } from "@/components/icons/emblems";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { AuthorAvatar, resolveAuthor } from "@/components/discussion/message";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { buildFeedGroupUrl, parseShellPath, updateShellUrl } from "@/components/shell/navigation";
import type { FeedChannel, FeedMessage } from "@/components/shell/types";
import { fileTokensToPlainText } from "@/lib/discussion/file-tokens";
import { mentionsToPlainText } from "@/lib/projects/mentions";
import { useLocale } from "@/lib/i18n";
import { feedSearchSnippet, normalizeFeedSearchQuery } from "@/lib/feed/search";
import { useFeedChannels, useFeedMentionables } from "./feed-hooks";
import { useFeedLocation } from "./feed-location";

export type FeedResult = {
  message: FeedMessage;
  channel: FeedChannel;
  has_unread?: boolean;
  reply_count?: number;
  last_activity_at?: string;
};
export type FeedResultPage = {
  results: FeedResult[];
  has_more: boolean;
  next_before?: string | null;
};

function Snippet({ body, query }: { body: string; query: string }) {
  const text = fileTokensToPlainText(mentionsToPlainText(body)).replace(
    /\s+/g,
    " ",
  );
  const snippet = feedSearchSnippet(text, query);
  return (
    <span>
      {snippet.leadingEllipsis && "…"}
      {snippet.parts.map((part, index) => part.match ? (
          <mark key={index} className="rounded bg-amber-200/70 text-inherit dark:bg-amber-500/30">
            {part.text}
          </mark>
        ) : <React.Fragment key={index}>{part.text}</React.Fragment>)}
      {snippet.trailingEllipsis && "…"}
    </span>
  );
}

export function FeedResultRow({
  result,
  query = "",
  onOpen,
}: {
  result: FeedResult;
  query?: string;
  onOpen: () => void;
}) {
  const { t, locale } = useLocale();
  const { mentionables } = useFeedMentionables();
  const author = resolveAuthor(result.message, mentionables, t);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full gap-3 border-b px-5 py-4 text-left last:border-b-0 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <AuthorAvatar author={author} />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{author.name}</span>
          <span className="inline-flex min-w-0 items-center gap-1">
            {result.channel.visibility === "members" ? (
              <Lock className="size-4 shrink-0" />
            ) : (
              <GroupChatIcon className="size-4 shrink-0" />
            )}
            <span className="max-w-40 truncate">{result.channel.name}</span>
          </span>
          <time
            className="ml-auto text-[11px]"
            dateTime={result.last_activity_at ?? result.message.created_at}
          >
            {new Date(
              result.last_activity_at ?? result.message.created_at,
            ).toLocaleDateString(locale, { month: "short", day: "numeric" })}
          </time>
          {result.has_unread && (
            <span
              className="size-2 rounded-full bg-primary"
              aria-label={t("Unread messages")}
            />
          )}
        </span>
        <span className="block break-words text-sm leading-6">
          <Snippet body={result.message.body} query={query} />
        </span>
        {result.reply_count !== undefined && (
          <span className="block text-xs font-medium text-primary">
            {t("{count} replies", { count: result.reply_count })}
          </span>
        )}
        {result.message.parent_id && (
          <span className="block text-xs text-muted-foreground">
            {t("Reply in thread")}
          </span>
        )}
      </span>
    </button>
  );
}

export function FeedSearchButton() {
  const { t } = useLocale();
  const slug = useWorkspaceSlug();
  const { pathname } = useFeedLocation();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [composing, setComposing] = React.useState(false);
  const [debounced, setDebounced] = React.useState("");
  const [group, setGroup] = React.useState("");
  const [author, setAuthor] = React.useState("");
  const { channels } = useFeedChannels();
  const { mentionables } = useFeedMentionables();
  const fetchJson = useWorkspaceJsonFetcher();
  React.useEffect(() => {
    if (composing) return;
    const timer = setTimeout(() => setDebounced(normalizeFeedSearchQuery(query)), 200);
    return () => clearTimeout(timer);
  }, [query, composing]);
  React.useEffect(() => {
    const show = (event: Event) => {
      setGroup(
        (event as CustomEvent<{ groupId?: string }>).detail?.groupId ?? "",
      );
      setOpen(true);
    };
    window.addEventListener("agent-os:feed-search", show);
    return () => window.removeEventListener("agent-os:feed-search", show);
  }, []);
  const search = useInfiniteQuery({
    queryKey: ["feed", "search", slug, debounced, group, author],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams({ q: debounced });
      if (group) params.set("group", group);
      if (author) params.set("author", author);
      if (pageParam) params.set("before", pageParam);
      return fetchJson<FeedResultPage>(`/api/feed/search?${params}`, {
        signal,
      });
    },
    getNextPageParam: (page) => (page.has_more ? page.next_before : undefined),
    enabled: open && !!debounced,
  });
  const results = search.data?.pages.flatMap((p) => p.results) ?? [];
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setGroup(parseShellPath(pathname, slug).feedChannelId ?? "");
          setOpen(true);
        }}
        className="flex h-8 items-center gap-2 rounded-md border bg-background px-3 text-xs text-muted-foreground shadow-xs hover:bg-muted"
      >
        <Search className="size-3.5" />
        <span>{t("Search messages")}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader>
            <DialogTitle>{t("Search messages")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 border-b px-5 pb-4 pt-2">
            <div className="flex items-center gap-2 rounded-lg border px-3">
              <Search className="size-4 text-muted-foreground" />
              <input
                autoFocus
                type="search"
                maxLength={200}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                placeholder={t("Find a message…")}
                aria-label={t("Search messages")}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none [&::-webkit-search-cancel-button]:appearance-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label={t("Clear search")}
                  onClick={() => setQuery("")}
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("Separate keywords with spaces. Full-width and half-width characters match.")}
            </p>
            <div className="flex gap-2">
              <select
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                aria-label={t("Group")}
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
              >
                <option value="">{t("All groups")}</option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
              <select
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                aria-label={t("Author")}
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
              >
                <option value="">{t("Everyone")}</option>
                {mentionables.people.map((p) => (
                  <option key={p.userId} value={`user:${p.userId}`}>
                    {p.name ?? p.email}
                  </option>
                ))}
                {mentionables.agents.map((a) => (
                  <option key={a.agentId} value={`agent:${a.agentId}`}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="min-h-40 overflow-y-auto" aria-live="polite">
            {results.length > 0 && (
              <p className="border-b px-5 py-2 text-xs text-muted-foreground">{t("Best matches first")}</p>
            )}
            {!debounced ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {t("Search conversations in your groups, including replies.")}
              </p>
            ) : search.isLoading ? (
              <div className="flex justify-center p-8">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            ) : search.error ? (
              <div role="alert" className="p-8 text-center text-sm">
                <p>{t("Could not search messages.")}</p>
                <Button variant="ghost" onClick={() => void search.refetch()}>
                  {t("Retry")}
                </Button>
              </div>
            ) : results.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {t("No messages found. Try another phrase or group.")}
              </p>
            ) : (
              results.map((result) => (
                <FeedResultRow
                  key={result.message.id}
                  result={result}
                  query={debounced}
                  onOpen={() => {
                    setOpen(false);
                    updateShellUrl(
                      `${buildFeedGroupUrl(slug, result.channel.id)}?message=${result.message.id}&feedThread=${result.message.parent_id ?? result.message.id}`,
                    );
                  }}
                />
              ))
            )}
            {search.hasNextPage && (
              <div className="p-3 text-center">
                <Button
                  variant="ghost"
                  disabled={search.isFetchingNextPage}
                  onClick={() => void search.fetchNextPage()}
                >
                  {t("Load more")}
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
