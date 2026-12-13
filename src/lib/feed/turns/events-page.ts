/**
 * Catch-up for a live discussion view: the events after a sequence number,
 * the same contract as a group's (`/api/feed/channels/[id]/events`). A
 * project's discussions share one stream (`project:<id>`, every anchor; the
 * client keeps the events whose payload names its anchor) and each ticket has
 * its own (`ticket:<id>`). The stream name is also the private Broadcast
 * topic. Pure; the routes do the reading.
 */

export const DISCUSSION_EVENTS_PAGE_SIZE = 200;

export function projectEventStream(projectId: string): string {
  return `project:${projectId}`;
}

export function ticketEventStream(ticketId: string): string {
  return `ticket:${ticketId}`;
}

/** `?after=` as a sequence number, `0` when absent, null when malformed. */
export function parseEventCursor(value: string | null): number | null {
  const raw = value ?? "0";
  return /^\d{1,15}$/.test(raw) ? Number(raw) : null;
}

export type CatchUpEvent = { seq: number };

/**
 * One page from the events fetched after `after` (up to one more than the
 * page size). Sequence numbers are contiguous per stream (one counter row,
 * taken in the writing transaction), so a first event past `after + 1` means
 * the log was pruned that far: `reset` tells the client to reload instead.
 */
export function catchUpPage<T extends CatchUpEvent>(
  fetched: readonly T[],
  after: number,
  lastSeq: number,
  pageSize: number = DISCUSSION_EVENTS_PAGE_SIZE,
): { events: T[]; last_seq: number; has_more: boolean; reset: boolean } {
  const page = fetched.slice(0, pageSize);
  const reset = after < lastSeq && (page.length === 0 || page[0].seq > after + 1);
  return {
    events: reset ? [] : page,
    last_seq: lastSeq,
    has_more: !reset && fetched.length > pageSize,
    reset,
  };
}
