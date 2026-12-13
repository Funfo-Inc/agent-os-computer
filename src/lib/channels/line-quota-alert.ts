/**
 * The `line_quota_alert` inbox notification: an agent's LINE Official Account
 * is running out of monthly messages (`low`, at 80%) or has run out (`out`).
 * Written by `/api/runtime/line/quota-alert`, read back by the inbox route and
 * the notification email.
 */

export const LINE_QUOTA_ALERT_KIND = "line_quota_alert";

export type LineQuotaAlertLevel = "low" | "out";

export type LineQuotaAlertPayload = {
  agentSlug: string;
  agentName: string;
  level: LineQuotaAlertLevel;
  /** The monthly allowance; null when LINE didn't say. */
  limit: number | null;
  /** Messages counted this month; null when LINE didn't say. */
  used: number | null;
  /** `yyyy-mm` in Japan time, the month the allowance belongs to. */
  month: string;
};

/**
 * The month LINE's allowance belongs to, in Japan time: it resets on the 1st,
 * and one alert per level per month is the whole point.
 */
export function japanMonth(now: Date = new Date()): string {
  const japan = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${japan.getUTCFullYear()}-${String(japan.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** A stored payload, or null when it's missing what the row needs. */
export function parseLineQuotaAlertPayload(raw: unknown): LineQuotaAlertPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const agentSlug = typeof p.agentSlug === "string" && p.agentSlug ? p.agentSlug : null;
  const level = p.level === "low" || p.level === "out" ? p.level : null;
  if (!agentSlug || !level) return null;
  const count = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  return {
    agentSlug,
    agentName: typeof p.agentName === "string" && p.agentName ? p.agentName : agentSlug,
    level,
    limit: count(p.limit),
    used: count(p.used),
    month: typeof p.month === "string" ? p.month : "",
  };
}
