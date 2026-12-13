"use client";

import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import * as React from "react";

import type { DiscussionMessageData } from "@/components/discussion/message";
import type { MentionDirectory } from "@/components/shell/types";
import {
  applyLiveEvents,
  applyLiveEventsToThread,
  GroupEventSequencer,
  newestLoadedSeq,
  parseGroupEvent,
  type GroupEvent,
  type GroupEventsPage,
  type LiveData,
  type LiveListKey,
  type LiveMessageLike,
  type LiveThreadContext,
} from "@/lib/feed/turns/events";
import { onConnectionWake } from "@/lib/browser/connection-wake";
import { isLocalEdition } from "@/lib/local-edition";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { supabaseBrowser } from "@/lib/supabase/browser";

/**
 * A turn-engine conversation's live view (docs/plans/robust-group-chat.md,
 * "Realtime") — an HQ group, a project's discussions, or a ticket's. Its
 * private Broadcast topic carries every change as an event, applied straight
 * into the message caches (a live card's frames included), with gaps filled
 * from the stream's `/events` route by sequence number.
 *
 * Without Realtime (a self-hosted stack with it off, a token the topic
 * refuses, a dropped socket) the same catch-up runs on a timer, so the
 * conversation stays live either way. Unread dots keep their own path.
 */

/** Catch-up cadence while the topic isn't connected. */
const POLL_MS = 3_000;
/** A socket that hasn't joined by now is treated as none. */
const JOIN_TIMEOUT_MS = 10_000;
/** A tab in the background at least this long may have lost its socket. */
const WAKE_POLL_AFTER_AWAY_MS = 30_000;
/**
 * How long to poll after a wake: long enough for Realtime to miss a heartbeat
 * (one every 25 s) on a dead socket and rejoin.
 */
const WAKE_POLL_WINDOW_MS = 60_000;

export type ConversationLiveState = "off" | "connecting" | "live" | "polling";

/** A cache the stream writes into. */
export type ConversationLiveCache =
  /** The conversation's paged list (`useInfiniteQuery`). */
  | { kind: "paged"; queryKey: QueryKey; listKey: LiveListKey }
  /** Thread panels with their own query; every query under the prefix. */
  | { kind: "thread"; queryKey: QueryKey };

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * A message row from an event payload: the payload's own fields (anchor,
 * ticket, card…) over what the cache knew, keeping the joins and flags the
 * server adds on a full load.
 */
export function liveMessageFromEvent<M extends DiscussionMessageData>(
  payload: Record<string, unknown>,
  existing: M | undefined,
  directory: MentionDirectory,
  callerUserId: string | null,
): M | null {
  const id = str(payload.id);
  const createdAt = str(payload.created_at);
  if (!id || !createdAt) return null;
  const agentId = str(payload.agent_id);
  const authorId = str(payload.author_id);
  const known = agentId ? directory.agents.find((agent) => agent.agentId === agentId) : undefined;
  const status = payload.status === "streaming" || payload.status === "failed" ? payload.status : "complete";
  // New rows get the flags the server would give the caller's own message;
  // anything subtler (an agent the caller controls) arrives with the next load.
  const own = !agentId && authorId !== null && authorId === callerUserId;
  return {
    ...(existing ?? {}),
    ...payload,
    id,
    tenant_id: (existing as { tenant_id?: string } | undefined)?.tenant_id ?? "",
    parent_id: str(payload.parent_id),
    author_id: authorId,
    agent_id: agentId,
    agent: existing?.agent ?? (known ? { id: known.agentId, slug: known.slug, name: known.name } : null),
    body: str(payload.body) ?? "",
    reactions:
      payload.reactions && typeof payload.reactions === "object"
        ? (payload.reactions as Record<string, string[]>)
        : (existing?.reactions ?? {}),
    created_at: createdAt,
    updated_at: str(payload.updated_at) ?? createdAt,
    status,
    card: payload.card ?? null,
    turn_id: str(payload.turn_id),
    seq: typeof payload.seq === "number" ? payload.seq : ((existing as { seq?: number | null } | undefined)?.seq ?? null),
    // A card is the agent computer's to write until its turn ends.
    can_edit: status === "streaming" ? false : (existing?.can_edit ?? own),
    can_delete: existing?.can_delete ?? own,
  } as unknown as M;
}

export function useConversationLive<M extends DiscussionMessageData & LiveMessageLike>({
  topic,
  eventsPath,
  enabled,
  ready,
  caches,
  accepts,
  seedFromLoaded = true,
  directory,
  callerUserId,
}: {
  /** `group:<id>` | `project:<id>` | `ticket:<id>`. */
  topic: string;
  /** The stream's catch-up route, without the query string. */
  eventsPath: string;
  /** The conversation is on the turn engine. */
  enabled: boolean;
  /** The first page has loaded, so its newest seq is known. */
  ready: boolean;
  caches: ConversationLiveCache[];
  /** Keep only this conversation's events (a project stream carries every anchor). */
  accepts?: (event: GroupEvent) => boolean;
  /**
   * Start from the newest seq the loaded rows carry. Off for a stream shared
   * by several conversations: this one's rows can be far behind the stream,
   * so it starts from the stream's end and reloads once instead.
   */
  seedFromLoaded?: boolean;
  directory: MentionDirectory;
  callerUserId: string | null;
}): ConversationLiveState {
  const queryClient = useQueryClient();
  const fetchJson = useWorkspaceJsonFetcher();
  const [state, setState] = React.useState<ConversationLiveState>("off");
  // Read through refs so a directory refresh or a new caches array doesn't
  // tear down the socket.
  const latest = React.useRef({ directory, callerUserId, fetchJson, caches, accepts });
  React.useEffect(() => {
    latest.current = { directory, callerUserId, fetchJson, caches, accepts };
  });

  React.useEffect(() => {
    if (!enabled || !ready) {
      setState("off");
      return;
    }
    const toMessage = (payload: Record<string, unknown>, existing: M | undefined) =>
      liveMessageFromEvent<M>(payload, existing, latest.current.directory, latest.current.callerUserId);
    const apply = (events: GroupEvent[]) => {
      const accepted = latest.current.accepts;
      for (const cache of latest.current.caches) {
        if (cache.kind === "paged") {
          queryClient.setQueryData<LiveData<M, never>>(cache.queryKey, (data) =>
            applyLiveEvents(data, events, { toMessage, listKey: cache.listKey, accepts: accepted }),
          );
        } else {
          queryClient.setQueriesData<LiveThreadContext<M>>({ queryKey: cache.queryKey }, (data) =>
            applyLiveEventsToThread(data, accepted ? events.filter(accepted) : events, { toMessage }),
          );
        }
      }
    };
    const reload = () => {
      for (const cache of latest.current.caches) void queryClient.invalidateQueries({ queryKey: cache.queryKey });
    };
    const sequencer = new GroupEventSequencer({
      fetchAfter: async (after) => {
        const page = await latest.current.fetchJson<Partial<GroupEventsPage>>(`${eventsPath}?after=${after}`);
        return {
          events: (page.events ?? []).map(parseGroupEvent).filter((event): event is GroupEvent => event !== null),
          last_seq: typeof page.last_seq === "number" ? page.last_seq : after,
          has_more: page.has_more === true,
          reset: page.reset === true,
        };
      },
      apply,
      reset: reload,
    });

    let seed: number | null = null;
    if (seedFromLoaded) {
      const loaded: { seq?: number | null }[] = [];
      for (const cache of latest.current.caches) {
        if (cache.kind !== "paged") continue;
        const data = queryClient.getQueryData<LiveData<M, never>>(cache.queryKey);
        for (const page of data?.pages ?? []) loaded.push(...(page[cache.listKey] ?? []));
      }
      seed = newestLoadedSeq(loaded);
    }
    let stopped = false;
    const catchUp = () => {
      void sequencer.catchUp().catch(() => undefined);
    };
    void sequencer.start(seed).catch(() => undefined);

    let poll: ReturnType<typeof setInterval> | undefined;
    const startPolling = () => {
      if (poll || stopped) return;
      setState("polling");
      poll = setInterval(catchUp, POLL_MS);
    };
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = undefined;
    };

    // A local edition runs no Realtime service: poll from the start, and
    // never open a socket that would only fail and retry.
    if (isLocalEdition()) {
      startPolling();
      const stopLocalWake = onConnectionWake(() => {
        if (!stopped) catchUp();
      });
      return () => {
        stopped = true;
        sequencer.stop();
        stopPolling();
        stopLocalWake();
      };
    }

    setState("connecting");
    const supabase = supabaseBrowser();
    const channel = supabase.channel(topic, { config: { private: true } });
    channel.on("broadcast", { event: "*" }, (message: { payload?: unknown }) => {
      const event = parseGroupEvent(message.payload);
      if (event) sequencer.receive(event);
    });
    // The topic is private: it authorizes the session's own token against the
    // conversation's access rules, so the token must be current before joining.
    void supabase.realtime
      .setAuth()
      .catch(() => undefined)
      .then(() => {
        if (stopped) return;
        channel.subscribe((status) => {
          if (stopped) return;
          if (status === "SUBSCRIBED") {
            stopPolling();
            setState("live");
            // Whatever happened while the socket was down.
            catchUp();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            startPolling();
          }
        });
      });
    const fallback = setTimeout(() => {
      if (!stopped && channel.state !== "joined") startPolling();
    }, JOIN_TIMEOUT_MS);

    // Back from sleep, the background, or a dropped network: fetch what was
    // missed right away. After a real absence the socket may also be dead
    // without having said so — Realtime only notices at a missed heartbeat,
    // and a live card would sit on its last frame until then — so poll too
    // until it has had time to notice and rejoin. A rejoin (SUBSCRIBED) ends
    // the polling early; a socket that survived ends it when the window does.
    let wakeWindow: ReturnType<typeof setTimeout> | undefined;
    const stopWake = onConnectionWake((wake) => {
      if (stopped) return;
      catchUp();
      if (wake.reason === "visible" && wake.awayMs < WAKE_POLL_AFTER_AWAY_MS) return;
      startPolling();
      clearTimeout(wakeWindow);
      wakeWindow = setTimeout(() => {
        if (stopped || channel.state !== "joined") return;
        stopPolling();
        setState("live");
      }, WAKE_POLL_WINDOW_MS);
    });
    return () => {
      stopped = true;
      sequencer.stop();
      stopPolling();
      clearTimeout(fallback);
      clearTimeout(wakeWindow);
      stopWake();
      void supabase.removeChannel(channel);
    };
  }, [topic, eventsPath, enabled, ready, seedFromLoaded, queryClient]);

  return state;
}
