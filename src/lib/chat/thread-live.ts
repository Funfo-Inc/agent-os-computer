/**
 * Live updates for an agent chat thread: its private Realtime topic
 * `chat:<sessionId>`, where the database announces every change to the
 * thread's runs (a run created, given its runtime id, changing status — see
 * supabase/migrations/20261212110000_baseline.sql).
 *
 * A broadcast carries no state worth trusting on its own. It only says "this
 * thread changed": the viewer re-reads the thread's runs and transcript
 * through the API (the thread-sync poll), so a missed or duplicated
 * broadcast is harmless. The topic is authorized like the thread — its owner
 * or a member it is shared with — and a refused join (a channel mirror, a
 * surface session, a stack without the migration) just leaves the viewer on
 * its fallback poll.
 */

/** The slice of a Supabase client the topic needs (and a test can fake). */
export type ThreadTopicClient = {
  channel(
    topic: string,
    options: { config: { private: boolean } },
  ): ThreadTopicChannel;
  removeChannel(channel: ThreadTopicChannel): Promise<unknown>;
  realtime: { setAuth(): Promise<unknown> };
};

export type ThreadTopicChannel = {
  on(type: "broadcast", filter: { event: string }, callback: () => void): ThreadTopicChannel;
  subscribe(callback: (status: string) => void): unknown;
};

export type ThreadTopicListener = {
  /** The thread's runs changed: re-read it. */
  onChange: () => void;
  /**
   * The topic joined (true; also after every rejoin, when broadcasts may
   * have been missed — re-read then too) or was refused or dropped (false).
   */
  onJoined: (joined: boolean) => void;
};

type Topic = {
  listeners: Set<ThreadTopicListener>;
  channel: ThreadTopicChannel | null;
  joined: boolean;
};

/**
 * One Realtime channel per thread, shared by everything that watches it.
 * Supabase hands back the SAME channel for a repeated topic, so two views of
 * one thread each joining and leaving on their own would tear the channel
 * down under the other; this counts them instead, and lets a re-join after
 * a quick leave wait for the old channel's removal to finish.
 */
export function createChatThreadTopics(getClient: () => ThreadTopicClient) {
  const topics = new Map<string, Topic>();
  const removals = new Map<string, Promise<unknown>>();

  return function watchChatThread(sessionId: string, listener: ThreadTopicListener): () => void {
    const name = `chat:${sessionId}`;
    const existing = topics.get(name);
    if (existing) {
      existing.listeners.add(listener);
      if (existing.joined) queueMicrotask(() => listener.onJoined(true));
    } else {
      const topic: Topic = { listeners: new Set([listener]), channel: null, joined: false };
      topics.set(name, topic);
      const client = getClient();
      // The topic is private: it authorizes the session's own token against
      // the thread's access rule, so the token must be current before joining.
      void (removals.get(name) ?? Promise.resolve())
        .then(() => client.realtime.setAuth())
        .catch(() => undefined)
        .then(() => {
          if (topics.get(name) !== topic) return;
          const channel = client.channel(name, { config: { private: true } });
          topic.channel = channel;
          channel.on("broadcast", { event: "run" }, () => {
            if (topics.get(name) !== topic) return;
            for (const each of [...topic.listeners]) each.onChange();
          });
          channel.subscribe((status) => {
            if (topics.get(name) !== topic) return;
            const joined =
              status === "SUBSCRIBED"
                ? true
                : status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED"
                  ? false
                  : null;
            if (joined === null) return;
            topic.joined = joined;
            for (const each of [...topic.listeners]) each.onJoined(joined);
          });
        });
    }
    return () => {
      const topic = topics.get(name);
      if (!topic || !topic.listeners.delete(listener) || topic.listeners.size > 0) return;
      topics.delete(name);
      if (!topic.channel) return;
      const removal: Promise<unknown> = getClient()
        .removeChannel(topic.channel)
        .catch(() => undefined)
        .finally(() => {
          if (removals.get(name) === removal) removals.delete(name);
        });
      removals.set(name, removal);
    };
  };
}

/**
 * Where no Realtime service runs (the local edition, `local/` and the Mac
 * app): no socket is opened, so nothing retries in the background, and the
 * viewer stays on its fallback poll from the start.
 */
export function watchNoChatThread(_sessionId: string, _listener: ThreadTopicListener): () => void {
  return () => undefined;
}
