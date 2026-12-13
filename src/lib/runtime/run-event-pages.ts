/**
 * Reading a run's event log from its agent computer, a page at a time.
 *
 * `GET /admin/background-runs/<id>/events` limits how much one answer holds
 * (runtime 0.271.0). When more is left it says `hasMore`, and the next page
 * starts at the `lastSeq` it returned. An older agent computer answers with
 * the whole log and no `hasMore`, which reads here as a single, final page.
 *
 * Kept apart from the fetch itself so the paging can be tested without an
 * agent computer.
 */

export type RuntimeRunEvent = { seq?: unknown; payload?: unknown };

export type RunEventPage = {
  events?: unknown;
  lastSeq?: unknown;
  hasMore?: unknown;
  run?: { status?: unknown } | null;
};

export type RunEventPageResponse =
  | { ok: true; body: RunEventPage | null }
  | { ok: false; status: number; text: string };

export type RunEventRead =
  | {
      ok: true;
      /** The run's status as the first page reported it. */
      runStatus: string | null;
      /** False when reading stopped before the end of the log. */
      complete: boolean;
    }
  | { ok: false; status: number; text: string };

/**
 * The most pages one read follows. A page is about 8 MB at most, so this is
 * also the ceiling on what a single request to the app pulls through itself.
 * A log longer than this is read as far as it goes and reported incomplete.
 */
export const RUN_EVENT_MAX_PAGES = 12;

/** The query string for one page. */
export function runEventPageQuery(after: number, types?: readonly string[]): string {
  const query = new URLSearchParams({ after: String(after) });
  if (types && types.length > 0) query.set("types", types.join(","));
  return query.toString();
}

/**
 * Follows the log from the start, handing each page's events to `onPage` as
 * it arrives so the caller never holds more than one page it did not choose
 * to keep.
 *
 * A first page that fails is the read failing. A later page that fails ends
 * the read with what came before and `complete: false`: the events already
 * handed over are still true, and every caller here is either best-effort or
 * resumes from the last event it saw.
 */
export async function readRunEventPages(input: {
  fetchPage: (query: string) => Promise<RunEventPageResponse>;
  types?: readonly string[];
  onPage: (events: RuntimeRunEvent[]) => void | Promise<void>;
  maxPages?: number;
}): Promise<RunEventRead> {
  const maxPages = input.maxPages ?? RUN_EVENT_MAX_PAGES;
  let after = 0;
  let runStatus: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const response = await input.fetchPage(runEventPageQuery(after, input.types));
    if (!response.ok) {
      if (page === 0) return response;
      return { ok: true, runStatus, complete: false };
    }
    const body = response.body;
    if (page === 0 && typeof body?.run?.status === "string") runStatus = body.run.status;
    const events = Array.isArray(body?.events) ? (body.events as RuntimeRunEvent[]) : [];
    if (events.length > 0) await input.onPage(events);
    const lastSeq = typeof body?.lastSeq === "number" ? body.lastSeq : null;
    // No `hasMore` (an older agent computer), or a cursor that did not move:
    // this page was the last.
    if (body?.hasMore !== true || lastSeq === null || lastSeq <= after) {
      return { ok: true, runStatus, complete: true };
    }
    after = lastSeq;
  }
  return { ok: true, runStatus, complete: false };
}
