/**
 * A size limit for what a local edition archives to its own disk.
 *
 * In the cloud, trace days and run logs that age out of the agent computer are
 * archived to cloud storage and kept: it is cheap there. A local edition
 * archives to the same disk the person works on, so it needs a ceiling.
 *
 * The rule is the one T3 Code uses for its trace files (a rotating file with a
 * size and a count: `RotatingFileSink` in pingdotgg/t3code, MIT): a fixed
 * amount of disk, and when it is full the oldest goes first. Our pieces are
 * archived days instead of rotated files, so the limit is one number of bytes
 * shared by archived traces and archived run logs.
 *
 * No server-only imports here, so the rule can be tested on its own.
 */

/** About what T3 Code keeps for one trace file and its backups (10 MB x 11). */
export const DEFAULT_LOCAL_ARCHIVE_MAX_BYTES = 100 * 1024 * 1024;

/**
 * The limit in bytes: `LOCAL_ARCHIVE_MAX_BYTES`, or the default. `0` keeps no
 * archive at all: a day that ages out is deleted. Anything that is not a whole
 * number of bytes falls back to the default rather than to "no limit".
 */
export function localArchiveMaxBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = env.LOCAL_ARCHIVE_MAX_BYTES?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_LOCAL_ARCHIVE_MAX_BYTES;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : DEFAULT_LOCAL_ARCHIVE_MAX_BYTES;
}

export type ArchivedPiece = {
  /** UTC day the piece holds, `YYYY-MM-DD`. */
  day: string;
  bytes: number;
};

/**
 * Which archived pieces to delete so the rest fit in `maxBytes`: the newest
 * days are kept, the oldest go first. A day is kept or dropped whole, even
 * when it is several pieces (a trace day is up to five files, plus the run
 * logs of that day), so the archive never holds half a day.
 */
export function piecesOverBudget<T extends ArchivedPiece>(pieces: readonly T[], maxBytes: number): T[] {
  const byDay = new Map<string, T[]>();
  for (const piece of pieces) {
    const day = byDay.get(piece.day);
    if (day) day.push(piece);
    else byDay.set(piece.day, [piece]);
  }
  const newestFirst = [...byDay.keys()].sort().reverse();
  const drop: T[] = [];
  let kept = 0;
  let full = false;
  for (const day of newestFirst) {
    const dayPieces = byDay.get(day) as T[];
    const dayBytes = dayPieces.reduce((sum, piece) => sum + Math.max(0, piece.bytes), 0);
    // Once one day does not fit, every older day goes too: keeping an older
    // day that happens to be small would leave a hole in the history.
    if (!full && kept + dayBytes <= maxBytes) {
      kept += dayBytes;
    } else {
      full = true;
      drop.push(...dayPieces);
    }
  }
  return drop;
}
