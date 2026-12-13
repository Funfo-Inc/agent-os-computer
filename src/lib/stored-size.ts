/**
 * A size a person set by dragging a divider (a panel's width, a pane's
 * height), kept in this browser so a reload opens the page as they left it.
 * Per browser, like the theme: how this screen is laid out, not a setting
 * that follows the person to another device.
 *
 * Both calls are safe where storage is missing or refused (a private window,
 * blocked site data, the server): a read finds nothing, a write is dropped and
 * the size holds until the page reloads.
 */

/** The saved size, kept within `min`..`max` (the window may have shrunk since); `null` when none is saved. */
export function readStoredSize(key: string, min: number, max: number): number | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return null;
  return Math.round(Math.min(max, Math.max(min, value)));
}

export function writeStoredSize(key: string, size: number): void {
  if (!Number.isFinite(size)) return;
  try {
    window.localStorage.setItem(key, String(Math.round(size)));
  } catch {
    // Refused: the size holds until the page reloads.
  }
}
