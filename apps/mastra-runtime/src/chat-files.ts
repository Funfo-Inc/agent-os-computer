// Which chat apps take a file the agent sends INTO the conversation, and the
// browser screenshots a turn has taken, kept so `chat_send_file` can send one.
//
// WeChat only, for now. The owner decided on 2026-11-16 that a WeChat agent
// sends the file itself (an Excel workbook, a PDF, a picture) through WeChat's
// own file transfer, not a members-only download link. The other chat apps
// keep `file_link`. Adding one here means its adapter's `postMessage` delivers
// `{ files }` and a refused file throws instead of vanishing.

/** Chat apps whose adapter delivers a file as a real file in the conversation. */
const SENDS_FILES: Record<string, string> = { wechat: "WeChat" };

/** WeChat's own cap for one file (wechat-adapter.ts, MAX_MEDIA_BYTES). */
export const CHAT_FILE_MAX_BYTES = 20 * 1024 * 1024;

/** True when an agent can send files into this chat app with `chat_send_file`. */
export function chatSendsFiles(platform: string | null | undefined): boolean {
  return typeof platform === "string" && Object.hasOwn(SENDS_FILES, platform);
}

/** The app's name as people know it ("WeChat"), or null when it takes no files. */
export function chatFileAppName(platform: string | null | undefined): string | null {
  return chatSendsFiles(platform) ? SENDS_FILES[platform as string]! : null;
}

// --- Screenshots a turn took -------------------------------------------------
// `browser_screenshot` uploads its picture for the web app and hands the model
// only a line of text, so the bytes are gone by the time the agent decides to
// send the page. On a turn in a chat app that takes files, the latest one is
// kept here, keyed by the turn (reply-buttons.ts `channelTurnKey`), for at most
// 30 minutes. A few turns at once, a couple of MB each: memory, not disk.

export type TurnScreenshot = { bytes: Buffer; url: string | null; title: string | null; at: number };

const SCREENSHOT_TTL_MS = 30 * 60_000;
const MAX_KEPT_SCREENSHOTS = 8;
const screenshots = new Map<string, TurnScreenshot>();

function dropExpired(now: number): void {
  for (const [key, shot] of screenshots) {
    if (now - shot.at > SCREENSHOT_TTL_MS) screenshots.delete(key);
  }
}

/** Keep this turn's newest screenshot, replacing the one before it. */
export function rememberTurnScreenshot(
  turnKey: string,
  shot: { bytes: Buffer; url?: string | null; title?: string | null },
  now = Date.now(),
): void {
  dropExpired(now);
  screenshots.delete(turnKey);
  screenshots.set(turnKey, { bytes: shot.bytes, url: shot.url ?? null, title: shot.title ?? null, at: now });
  while (screenshots.size > MAX_KEPT_SCREENSHOTS) {
    const oldest = screenshots.keys().next().value;
    if (oldest === undefined) break;
    screenshots.delete(oldest);
  }
}

/** This turn's newest screenshot, or null when it took none (or it expired). */
export function latestTurnScreenshot(turnKey: string, now = Date.now()): TurnScreenshot | null {
  dropExpired(now);
  return screenshots.get(turnKey) ?? null;
}

/** Tests only. */
export function __resetTurnScreenshots(): void {
  screenshots.clear();
}
