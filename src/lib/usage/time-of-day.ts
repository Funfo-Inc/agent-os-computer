/** Every bucket that starts at the same local time of day. */
export type DaySlot = {
  /** Local minutes after midnight the slot starts at. */
  minute: number;
  /** Chronological bucket starts merged into this slot. */
  timestamps: string[];
  values: (number | null)[];
};

/**
 * Lay a rolling window's buckets out as one local day, midnight to midnight.
 * A 24h window's partial first and last hours start at the same clock time, so
 * they share a slot. Amounts per interval (`sum`) add up, so the slot covers
 * exactly one hour; it is unknown when either bucket is. Running counts
 * (`latest`) keep the newer bucket, since adding two counts means nothing.
 * `nowAt` is where the window end falls, in slot units: slots left of it hold
 * today's buckets, slots right of it the previous day's.
 */
export function arrangeByTimeOfDay(
  points: { timestamp: string; values: (number | null)[] }[],
  end: string,
  stepMs: number,
  minuteOfDay: (timestamp: string) => number,
  merge: "sum" | "latest" = "sum",
): { slots: DaySlot[]; nowAt: number | null } {
  const byMinute = new Map<number, DaySlot>();
  for (const point of points) {
    const minute = minuteOfDay(point.timestamp);
    const slot = byMinute.get(minute);
    if (!slot) {
      byMinute.set(minute, {
        minute,
        timestamps: [point.timestamp],
        values: [...point.values],
      });
      continue;
    }
    if (merge === "latest") {
      slot.timestamps = [point.timestamp];
      slot.values = [...point.values];
      continue;
    }
    slot.timestamps.push(point.timestamp);
    slot.values = slot.values.map((value, i) => {
      const other = point.values[i];
      return value === null || other === null ? null : value + other;
    });
  }
  const slots = [...byMinute.values()].sort((a, b) => a.minute - b.minute);
  const last = points.at(-1);
  if (!last) return { slots, nowAt: null };
  const index = slots.findIndex(
    (slot) => slot.minute === minuteOfDay(last.timestamp),
  );
  return {
    slots,
    nowAt: index + (Date.parse(end) - Date.parse(last.timestamp)) / stepMs,
  };
}
