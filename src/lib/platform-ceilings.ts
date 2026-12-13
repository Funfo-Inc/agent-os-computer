/**
 * Ceilings on what one agent computer can make the platform do in a day.
 *
 * Each of these costs the platform something every customer shares: mail sent
 * from the platform's address, and pages served from the app's own domain.
 * None had a limit, so one agent computer that is misused, or whose server is
 * taken over, could send or publish without end. These are brakes, set at
 * roughly ten times the busiest day seen so far (the 60 days to 2026-11-14):
 * nobody doing ordinary work comes near them. Past a ceiling the work itself
 * still happens (the inbox row is written, the member can still share a link
 * by hand); only the part that leaves the platform stops.
 *
 * Counted from the tables that already record each thing, over a rolling 24
 * hours. A count is read and then acted on, so requests at the same moment can
 * pass a ceiling by a few.
 */
export const CEILING_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Notification emails for one agent computer. Busiest day seen: 94 (95th
 * percentile 26; busiest hour 41).
 */
export const NOTIFICATION_EMAILS_PER_DAY = 1_000;

/** Links an agent computer's agents may make. Busiest day seen: 10. */
export const FILE_LINKS_PER_DAY = 200;

/**
 * Links agents may make PUBLIC (a page anyone can open on the app's domain).
 * None had ever been made public when this was set. A member can still make a
 * link public from its page; that is a person's own act and is not counted.
 */
export const PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY = 20;

/** The start of the window, as the timestamp the queries compare with. */
export function ceilingWindowStart(now: number = Date.now()): string {
  return new Date(now - CEILING_WINDOW_MS).toISOString();
}

/** True when `used` (already counted, the new one included or not) leaves no room for one more. */
export function overCeiling(used: number, ceiling: number): boolean {
  return used >= ceiling;
}
