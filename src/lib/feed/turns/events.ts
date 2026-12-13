/**
 * A turn-engine conversation's live view, on the client: the events its
 * private Broadcast topic carries (`group:<channelId>`, `project:<projectId>`
 * or `ticket:<ticketId>`, one per event-log row), applied straight into the
 * message caches, and the sequencer that keeps them gap-free by catching up
 * from the stream's `/events` route.
 *
 * Sequence numbers are contiguous per stream, so a skipped number is a missed
 * event: the sequencer holds later ones back, fetches what's missing, then
 * applies everything in order. Applying is idempotent (a message only moves
 * forward in `seq`), so the overlap between a page load and the catch-up
 * after it is harmless.
 *
 * Pure and client-safe: no React, no fetch of its own.
 */

export type GroupEventType = "message.created" | "message.updated" | "message.deleted" | "turn.status";

export type GroupEvent = {
  seq: number;
  type: GroupEventType;
  message_id: string | null;
  turn_id: string | null;
  payload: Record<string, unknown>;
};

/** `GET /api/feed/channels/<id>/events?after=<seq>`. */
export type GroupEventsPage = {
  events: GroupEvent[];
  last_seq: number;
  has_more: boolean;
  /** The log no longer reaches back to `after`: reload the group instead. */
  reset: boolean;
};

const TYPES = new Set<GroupEventType>(["message.created", "message.updated", "message.deleted", "turn.status"]);
const LIVE_TURN = new Set(["queued", "ready", "delivered", "working"]);

/** A Broadcast payload or catch-up row, validated; null for anything else. */
export function parseGroupEvent(value: unknown): GroupEvent | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const seq = typeof raw.seq === "number" ? raw.seq : Number(raw.seq);
  if (!Number.isSafeInteger(seq) || seq <= 0) return null;
  if (!TYPES.has(raw.type as GroupEventType)) return null;
  const payload = raw.payload && typeof raw.payload === "object" && !Array.isArray(raw.payload)
    ? (raw.payload as Record<string, unknown>)
    : {};
  return {
    seq,
    type: raw.type as GroupEventType,
    message_id: typeof raw.message_id === "string" ? raw.message_id : null,
    turn_id: typeof raw.turn_id === "string" ? raw.turn_id : null,
    payload,
  };
}

// ---------------------------------------------------------------------------
// Applying events to the caches

/** The message fields the reducer reads; surfaces keep their own extra fields. */
export type LiveMessageLike = {
  id: string;
  parent_id: string | null;
  created_at: string;
  seq?: number | null;
};

/** The waiting / typing row of a turn that hasn't posted its card yet. */
export type LivePendingLike = {
  runId: string;
  agentId: string | null;
  status: string;
  progress?: string | null;
  threadRootId: string | null;
};

/**
 * One page of a conversation's message cache. Groups keep their rows under
 * `messages`; project and ticket discussions under `comments`.
 */
export type LivePage<M, P> = { messages?: M[]; comments?: M[]; pending?: P[] };
export type LiveData<M, P> = { pages: LivePage<M, P>[]; pageParams: unknown[] };
export type LiveListKey = "messages" | "comments";

export type ApplyContext<M extends LiveMessageLike> = {
  /** A message row from an event payload, keeping what the cache knew (joins, flags) about it. */
  toMessage: (payload: Record<string, unknown>, existing: M | undefined) => M | null;
  /** Where the page keeps its rows; `messages` by default. */
  listKey?: LiveListKey;
  /**
   * Whether an event is this cache's. A project's stream carries every one of
   * its discussions, so each dock keeps only its own anchor's.
   */
  accepts?: (event: GroupEvent) => boolean;
};

/** Events of one project discussion: the payload names the anchor (messages and turns alike). */
export function acceptsAnchor(anchorKind: string, anchorRef: string): (event: GroupEvent) => boolean {
  return (event) => event.payload.anchor_kind === anchorKind && event.payload.anchor_ref === anchorRef;
}

/**
 * A turn's waiting / typing row goes once its card is in the conversation:
 * the card is the indicator from then on. Turns without a card keep theirs.
 */
export function pendingWithoutCards<P extends { runId: string }>(
  pending: readonly P[],
  messages: readonly { turn_id?: string | null }[],
): P[] {
  if (pending.length === 0) return pending as P[];
  const carded = new Set(messages.map((message) => message.turn_id).filter((id): id is string => Boolean(id)));
  return carded.size === 0 ? (pending as P[]) : pending.filter((row) => !carded.has(row.runId));
}

function messageSeq(message: { seq?: number | null } | undefined): number {
  return typeof message?.seq === "number" ? message.seq : -1;
}

function byCreatedAt(a: LiveMessageLike, b: LiveMessageLike): number {
  return a.created_at.localeCompare(b.created_at);
}

/** The turn's pending row as the conversation lists it (src/lib/feed/turns/pending.ts). */
export function pendingStatusForTurn(status: string): string {
  return status === "queued" ? "waiting" : status === "working" ? "running" : "queued";
}

/**
 * Fold events into a conversation's paged message cache. Pages are
 * newest-first; a message the cache hasn't seen lands on the newest page.
 * Returns the same object when nothing changed, so React Query keeps its
 * referential identity.
 */
export function applyLiveEvents<M extends LiveMessageLike, P extends LivePendingLike>(
  data: LiveData<M, P> | undefined,
  events: readonly GroupEvent[],
  ctx: ApplyContext<M>,
): LiveData<M, P> | undefined {
  if (!data || data.pages.length === 0 || events.length === 0) return data;
  const key = ctx.listKey ?? "messages";
  const rows = (page: LivePage<M, P>): M[] => page[key] ?? [];
  let pages = data.pages;
  let changed = false;
  const touch = () => {
    if (!changed) {
      pages = pages.map((page) => ({ ...page }));
      changed = true;
    }
  };
  const find = (id: string): M | undefined => {
    for (const page of pages) {
      const hit = rows(page).find((message) => message.id === id);
      if (hit) return hit;
    }
    return undefined;
  };

  for (const event of events) {
    if (ctx.accepts && !ctx.accepts(event)) continue;
    if (event.type === "message.created" || event.type === "message.updated") {
      const id = typeof event.payload.id === "string" ? event.payload.id : event.message_id;
      if (!id) continue;
      const existing = find(id);
      // The POST and live event can arrive in either order. A live confirmation
      // retires its provisional row by client id, never by matching its text.
      const optimisticId = `pending:${id}`;
      const optimistic = find(optimisticId);
      const alreadyApplied = existing && messageSeq(existing) >= event.seq;
      if (alreadyApplied && !optimistic) continue;
      const next = alreadyApplied ? existing : ctx.toMessage(event.payload, existing);
      if (!next) continue;
      touch();
      if (optimistic) {
        pages = pages.map((page) => ({ ...page, [key]: rows(page).filter((message) => message.id !== optimisticId) }));
      }
      if (existing) {
        pages = pages.map((page) =>
          rows(page).some((message) => message.id === id)
            ? { ...page, [key]: rows(page).map((message) => (message.id === id ? next : message)) }
            : page,
        );
      } else {
        const [newest, ...rest] = pages;
        pages = [{ ...newest, [key]: [...rows(newest), next].sort(byCreatedAt) }, ...rest];
      }
    } else if (event.type === "message.deleted") {
      const id = typeof event.payload.id === "string" ? event.payload.id : event.message_id;
      if (!id || !find(id)) continue;
      touch();
      pages = pages.map((page) => ({
        ...page,
        // A thread's replies cascade with their root.
        [key]: rows(page).filter((message) => message.id !== id && message.parent_id !== id),
      }));
    } else if (event.type === "turn.status") {
      const turnId = typeof event.payload.id === "string" ? event.payload.id : event.turn_id;
      const status = typeof event.payload.status === "string" ? event.payload.status : null;
      if (!turnId || !status) continue;
      const [newest, ...rest] = pages;
      const current = newest.pending ?? [];
      const existing = current.find((row) => row.runId === turnId);
      if (!LIVE_TURN.has(status)) {
        if (!existing) continue;
        touch();
        pages = [{ ...newest, pending: current.filter((row) => row.runId !== turnId) }, ...rest];
        continue;
      }
      const pendingStatus = pendingStatusForTurn(status);
      if (existing?.status === pendingStatus) continue;
      const trigger =
        typeof event.payload.trigger_message_id === "string" ? find(event.payload.trigger_message_id) : undefined;
      const row = {
        ...(existing ?? {}),
        runId: turnId,
        agentId: typeof event.payload.agent_id === "string" ? event.payload.agent_id : (existing?.agentId ?? null),
        status: pendingStatus,
        progress: existing?.progress ?? null,
        // The reply lands where its question was asked.
        threadRootId: existing?.threadRootId ?? trigger?.parent_id ?? null,
      } as P;
      touch();
      pages = [
        {
          ...newest,
          pending: existing ? current.map((item) => (item.runId === turnId ? row : item)) : [...current, row],
        },
        ...rest,
      ];
    }
  }
  return changed ? { ...data, pages } : data;
}

/** A thread panel's cache: its root and replies. */
export type LiveThreadContext<M> = { messages: M[]; root_id: string; last_read_at: string | null };

export function applyLiveEventsToThread<M extends LiveMessageLike>(
  data: LiveThreadContext<M> | undefined,
  events: readonly GroupEvent[],
  ctx: ApplyContext<M>,
): LiveThreadContext<M> | undefined {
  if (!data) return data;
  let messages = data.messages;
  for (const event of events) {
    const id = typeof event.payload.id === "string" ? event.payload.id : event.message_id;
    if (!id) continue;
    if (event.type === "message.deleted") {
      if (messages.some((message) => message.id === id)) messages = messages.filter((message) => message.id !== id);
      continue;
    }
    if (event.type !== "message.created" && event.type !== "message.updated") continue;
    const parent = typeof event.payload.parent_id === "string" ? event.payload.parent_id : null;
    if (id !== data.root_id && parent !== data.root_id) continue;
    const existing = messages.find((message) => message.id === id);
    const optimisticId = `pending:${id}`;
    const optimistic = messages.some((message) => message.id === optimisticId);
    const alreadyApplied = existing && messageSeq(existing) >= event.seq;
    if (alreadyApplied && !optimistic) continue;
    const next = alreadyApplied ? existing : ctx.toMessage(event.payload, existing);
    if (!next) continue;
    if (optimistic) messages = messages.filter((message) => message.id !== optimisticId);
    messages = existing
      ? messages.map((message) => (message.id === id ? next : message))
      : [...messages, next].sort(byCreatedAt);
  }
  return messages === data.messages ? data : { ...data, messages };
}

// ---------------------------------------------------------------------------
// Keeping the stream gap-free

export type SequencerDeps = {
  fetchAfter: (after: number) => Promise<GroupEventsPage>;
  apply: (events: GroupEvent[]) => void;
  /** The log can't fill the gap any more: reload the group from scratch. */
  reset: () => void;
};

/** The largest `after` the events route accepts: answers the group's last_seq and no events. */
export const LATEST_CURSOR_PROBE = 999_999_999_999_999;

const MAX_CATCH_UP_PAGES = 20;

/**
 * Orders live events and fills gaps. `start` takes the newest `seq` the page
 * load reflected (null when no loaded message carries one); live events are
 * held until the cursor is known and while a catch-up runs.
 */
export class GroupEventSequencer {
  #cursor: number | null = null;
  #held: GroupEvent[] = [];
  #running: Promise<void> | null = null;
  #again = false;
  #stopped = false;

  constructor(private readonly deps: SequencerDeps) {}

  get cursor(): number | null {
    return this.#cursor;
  }

  /**
   * Begin from the page load's newest seq, or — without one — from the
   * group's current end, reloading once so nothing between the page load and
   * now is lost.
   */
  async start(fromSeq: number | null): Promise<void> {
    if (fromSeq !== null) {
      this.#cursor = fromSeq;
      return this.catchUp();
    }
    const page = await this.deps.fetchAfter(LATEST_CURSOR_PROBE);
    if (this.#stopped) return;
    this.#cursor = page.last_seq;
    this.deps.reset();
    return this.catchUp();
  }

  stop(): void {
    this.#stopped = true;
    this.#held = [];
  }

  /** A live event off the topic. */
  receive(event: GroupEvent): void {
    if (this.#stopped) return;
    const cursor = this.#cursor;
    if (cursor === null || this.#running) {
      this.#held.push(event);
      return;
    }
    if (event.seq <= cursor) return;
    if (event.seq === cursor + 1) {
      this.#cursor = event.seq;
      this.deps.apply([event]);
      return;
    }
    this.#held.push(event);
    // A failed fetch leaves the event held for the next catch-up (a poll, a reconnect).
    this.catchUp().catch(() => undefined);
  }

  /** Fetch whatever came after the cursor (a reconnect, a poll, a seen gap). */
  catchUp(): Promise<void> {
    if (this.#stopped || this.#cursor === null) return Promise.resolve();
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#catchUp().finally(() => {
      this.#running = null;
      if (this.#again && !this.#stopped) {
        this.#again = false;
        this.catchUp().catch(() => undefined);
      }
    });
    return this.#running;
  }

  async #catchUp(): Promise<void> {
    for (let pageCount = 0; pageCount < MAX_CATCH_UP_PAGES && !this.#stopped; pageCount += 1) {
      const cursor = this.#cursor ?? 0;
      const page = await this.deps.fetchAfter(cursor);
      if (this.#stopped) return;
      if (page.reset) {
        this.#cursor = page.last_seq;
        this.#held = this.#held.filter((event) => event.seq > page.last_seq);
        this.deps.reset();
      } else {
        const fresh = page.events.filter((event) => event.seq > cursor).sort((a, b) => a.seq - b.seq);
        const contiguous: GroupEvent[] = [];
        let next = cursor;
        for (const event of fresh) {
          if (event.seq !== next + 1) break;
          contiguous.push(event);
          next = event.seq;
        }
        if (contiguous.length > 0) {
          this.#cursor = next;
          this.deps.apply(contiguous);
        }
        if (page.has_more && contiguous.length > 0) continue;
      }
      // Live events that arrived meanwhile, applied while they line up.
      const held = this.#drainHeld();
      if (!held) return;
      // Still a hole in front of a held event: fetch again.
    }
    // The log never filled the hole (it shouldn't: seqs are contiguous). Don't
    // hold events forever; reload and continue from the newest one seen.
    if (!this.#stopped && this.#held.length > 0) {
      this.#cursor = Math.max(this.#cursor ?? 0, ...this.#held.map((event) => event.seq));
      this.#held = [];
      this.deps.reset();
    }
  }

  /** Apply held events that continue the cursor; true while one is still waiting behind a gap. */
  #drainHeld(): boolean {
    this.#held.sort((a, b) => a.seq - b.seq);
    const applied: GroupEvent[] = [];
    let cursor = this.#cursor ?? 0;
    const waiting: GroupEvent[] = [];
    for (const event of this.#held) {
      if (event.seq <= cursor) continue;
      if (event.seq === cursor + 1) {
        applied.push(event);
        cursor = event.seq;
      } else {
        waiting.push(event);
      }
    }
    this.#held = waiting;
    if (applied.length > 0) {
      this.#cursor = cursor;
      this.deps.apply(applied);
    }
    return waiting.length > 0;
  }
}

/** The newest change the page load reflected, or null when no loaded message carries a seq. */
export function newestLoadedSeq(messages: readonly { seq?: number | null }[]): number | null {
  let newest: number | null = null;
  for (const message of messages) {
    if (typeof message.seq === "number" && (newest === null || message.seq > newest)) newest = message.seq;
  }
  return newest;
}
