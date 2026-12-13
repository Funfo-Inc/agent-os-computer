/** Only these plan totals may leave the server. Resets are Unix milliseconds. */
export type PlanWindow = { minutes: number; percent: number; resetsAt: number | null };
export type CodingCliUsage = {
  windows: PlanWindow[];
  recentRequests?: { day: number; week: number } | null;
  state: "ready" | "unavailable" | "asleep" | "disconnected" | "update-computer";
};

type CodexWindow = { limit_window_seconds?: unknown; used_percent?: unknown; reset_at?: unknown };

/** Codex reports the duration of each window. A plan may have just one, of any length. */
export function codexPlanWindows(payload: {
  rate_limit?: { primary_window?: CodexWindow | null; secondary_window?: CodexWindow | null } | null;
} | null): PlanWindow[] {
  const limits = payload?.rate_limit;
  return [limits?.primary_window, limits?.secondary_window].flatMap((window) => {
    if (!window) return [];
    const { limit_window_seconds: duration, used_percent: percent, reset_at: reset } = window;
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 ||
      typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return [];
    const time = typeof reset === "number" && reset > 0 ? new Date(reset * 1000).getTime() : NaN;
    return [{ minutes: Math.max(1, Math.round(duration / 60)), percent, resetsAt: Number.isFinite(time) ? time : null }];
  });
}
