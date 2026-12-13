/**
 * Pure helpers for the Traces date-range lane, which reads one day range from
 * both stores: archived Parquet partitions for days the retention sweep has
 * moved to R2, and the runtime's hot store for the days after the newest one.
 */

function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export type DayRangeSplit = {
  /** Query archived partitions over the whole range. */
  archive: boolean;
  /** The part of the range still served by the hot store, if any. */
  hot: { startDay: string; endDay: string } | null;
};

/**
 * Days after the newest archived day are still hot; days up to it are
 * archived. The archive is queried up to one day past its newest partition as
 * well: a span straddling midnight has its end there, and a recovered store's
 * last partial day can be folded into the partition before it.
 */
export function splitDayRange(
  startDay: string,
  endDay: string,
  maxArchivedDay: string | null,
): DayRangeSplit {
  if (!maxArchivedDay) return { archive: false, hot: { startDay, endDay } };
  const hotStart = addDays(maxArchivedDay, 1);
  return {
    archive: startDay <= hotStart,
    hot: endDay >= hotStart ? { startDay: startDay > hotStart ? startDay : hotStart, endDay } : null,
  };
}

/**
 * Which store serves page `page` of a list stitched newest-first: the hot
 * store's pages come first (its days are all newer), then the archive's. The
 * last hot page can be short — that keeps every page a single query per store
 * instead of re-slicing the archive at an arbitrary offset.
 */
export function stitchedPage(
  page: number,
  perPage: number,
  hotTotal: number,
): { lane: "hot" | "archive"; page: number } {
  const hotPages = Math.ceil(hotTotal / perPage);
  return page < hotPages ? { lane: "hot", page } : { lane: "archive", page: page - hotPages };
}

/** Whether a stitched list has a page after `page`. */
export function stitchedHasMore(
  page: number,
  perPage: number,
  hotTotal: number,
  archiveTotal: number,
): boolean {
  return page + 1 < Math.ceil(hotTotal / perPage) + Math.ceil(archiveTotal / perPage);
}

export type TraceWindow = {
  /** Exact instants the list covers. */
  start: string;
  end: string;
  /** UTC days those instants touch — the partition and hot/archive key. */
  startDay: string;
  endDay: string;
};

/**
 * The window a date-lane request covers. Clients send the instants of the
 * viewer's local days (`startAt`/`endAt`); a request with only `start`/`end`
 * days is read as whole UTC days, as before.
 */
export function traceWindow(
  startDay: string,
  endDay: string,
  startAt: string | null,
  endAt: string | null,
): TraceWindow | null {
  if (startAt && endAt) {
    const start = new Date(startAt);
    const end = new Date(endAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return null;
    const iso = { start: start.toISOString(), end: end.toISOString() };
    return { ...iso, startDay: iso.start.slice(0, 10), endDay: iso.end.slice(0, 10) };
  }
  if (!DAY_RE.test(startDay) || !DAY_RE.test(endDay) || startDay > endDay) return null;
  return {
    start: `${startDay}T00:00:00.000Z`,
    end: `${endDay}T23:59:59.999Z`,
    startDay,
    endDay,
  };
}

/** The hot store's slice of `window`: from the hot store's first day on. */
export function hotWindow(window: TraceWindow, hot: { startDay: string }): { start: string; end: string } {
  const boundary = `${hot.startDay}T00:00:00.000Z`;
  return { start: window.start > boundary ? window.start : boundary, end: window.end };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
