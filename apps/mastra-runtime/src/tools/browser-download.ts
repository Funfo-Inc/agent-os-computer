import { createWriteStream, existsSync } from "node:fs";
import { mkdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { resolveWorkspaceIdentity } from "../workspace.js";
import { toolCallThreadId } from "./browser-thread-tabs.js";

export const BROWSER_DOWNLOAD_TOOL_ID = "browser_download";

/**
 * The bridge from Chromium to the user's workspace. Before this tool, a file
 * a site served — an invoice PDF, a CSV export — had nowhere to go: clicking
 * its link dropped the bytes into Playwright's temp dir and they were
 * discarded, so the one thing the browsing agent could not do was hand the
 * user the file it was looking at.
 *
 * Two capture modes, matching how the web actually serves files:
 *
 *  - `ref`: click a download link/button from the latest snapshot and catch
 *    the resulting `download` event. This is the path for sites that mark
 *    their responses `content-disposition: attachment`.
 *  - `url`: fetch a file URL through the page's request context, which shares
 *    the browser's cookies — so files behind the agent's signed-in session
 *    work. This is the path for links that OPEN the file instead of
 *    downloading it (a PDF rendered in the viewer), where clicking never
 *    emits a download event.
 *
 * Files land in `users/<user>/workspace/<thread>/outputs/` — the same
 * "agent deliverables" folder attachment staging creates — so the workspace
 * panel and the chat's path-to-preview-card rendering pick them up with no
 * extra plumbing.
 */

/** Same ceiling as attachment staging (`MAX_STAGE_BYTES`): the volume is shared. */
export const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024;

/** How long to wait for a click to actually start a download. */
const DOWNLOAD_EVENT_TIMEOUT_MS = 30_000;
const URL_FETCH_TIMEOUT_MS = 60_000;

// Structural slices of Playwright's Page/Locator/Download — the tool only
// needs these members, and fakes in the unit test implement exactly this.
export type DownloadLike = {
  suggestedFilename(): string;
  saveAs(path: string): Promise<void>;
};
export type LocatorLike = {
  click(options?: { timeout?: number }): Promise<void>;
};
export type ApiResponseLike = {
  ok(): boolean;
  status(): number;
  headers(): { [key: string]: string };
  body(): Promise<Buffer>;
};
export type PageLike = {
  waitForEvent(event: "download", options?: { timeout?: number }): Promise<DownloadLike>;
  request: {
    get(url: string, options?: { timeout?: number }): Promise<ApiResponseLike>;
  };
};
export type BrowserManagerLike = {
  getPage(): PageLike;
  getLocator(selectorOrRef: string): LocatorLike;
};

/**
 * Filename hygiene for a name that came from the web (suggestedFilename,
 * content-disposition, a URL segment) or from the model. Same rules as
 * attachment staging's `safeFilename`: it must stay a single path segment,
 * but non-ASCII (Japanese filenames) is preserved. Exported for the test.
 */
export function safeDownloadFilename(name: string | null | undefined): string {
  const cleaned = (name ?? "")
    .replace(/[\\/]+/g, "_")
    .replace(/[\u0000-\u001f]/g, "")
    .trim();
  // A dotfile-only or dots-only name would vanish or escape in a listing.
  const deDotted = cleaned.replace(/^\.+/, "");
  return deDotted.length > 0 ? deDotted.slice(0, 200) : "download";
}

/**
 * Pull a filename out of a `content-disposition` header, RFC 5987 `filename*=`
 * first (that's where non-ASCII names live), plain `filename=` second.
 * Exported for the test.
 */
export function filenameFromContentDisposition(header: string | undefined): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  return plain?.[1]?.trim() || null;
}

/** Last path segment of a URL, decoded — the usual name of a direct file link. */
export function filenameFromUrl(url: string): string | null {
  try {
    const segment = new URL(url).pathname.split("/").filter(Boolean).pop();
    if (!segment) return null;
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  } catch {
    return null;
  }
}

/**
 * `name.ext` → `name-2.ext` → `name-3.ext`… until the path is free. Downloads
 * repeat (the same export pulled next month), and silently overwriting last
 * month's file would destroy exactly the record the user is collecting.
 */
export function unclaimedPath(dir: string, filename: string): string {
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : "";
  let candidate = filename;
  for (let n = 2; existsSync(join(dir, candidate)); n += 1) {
    candidate = `${stem}-${n}${ext}`;
  }
  return candidate;
}

type DownloadArgs = {
  ref?: string;
  url?: string;
  filename?: string;
};

/**
 * Build the `browser_download` tool for ONE agent's browser session.
 *
 * `getManager` hands back the calling thread's tabs in that agent's browser
 * (launching it if needed) — injected as a thunk so the unit test can drive
 * the whole tool with a fake manager and a temp dir, no Chromium involved.
 */
export function makeBrowserDownloadTool(
  getManager: (threadId?: string) => Promise<BrowserManagerLike>,
  agentSlug: string,
): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_DOWNLOAD_TOOL_ID,
    description:
      "Save a file from the web into the current user's workspace. Pass `ref` to click a download link/button from the latest snapshot and capture the file it serves, or `url` to fetch a direct file link with this browser's cookies (works for files behind your signed-in session, and for links that open a viewer instead of downloading). Returns the saved file's workspace path — cite that path in backticks in your reply so the user gets a clickable preview card.",
    inputSchema: z.object({
      ref: z
        .string()
        .optional()
        .describe(
          "Element ref of the download link/button from the latest snapshot (e.g. @e5). Use when clicking it triggers a file download.",
        ),
      url: z
        .string()
        .optional()
        .describe(
          "Direct URL of the file to fetch with this browser's session cookies. Use for links that open the file in a viewer (PDFs), or when you already know the file URL.",
        ),
      filename: z
        .string()
        .max(200)
        .optional()
        .describe("Optional name for the saved file. Defaults to what the site calls it."),
    }),
    execute: async (input: unknown, context: unknown) => {
      const args = (input ?? {}) as DownloadArgs;
      if (!args.ref === !args.url) {
        return {
          success: false,
          hint: "Pass exactly one of `ref` (a download link/button to click) or `url` (a direct file link to fetch).",
        };
      }
      if (!agentSlug) {
        return {
          success: false,
          hint: "No agent identity on this run — downloads save into an agent's workspace, so they aren't available here.",
        };
      }

      const rc =
        context && typeof context === "object" && "requestContext" in context
          ? (context.requestContext as { get: (key: string) => unknown } | undefined)
          : undefined;
      const identity = resolveWorkspaceIdentity(rc);
      if (!identity) {
        return {
          success: false,
          hint: "This run carries no user identity, so there is no user workspace to save into.",
        };
      }
      const { workspaceUser, threadId } = identity;
      const relDir = threadId
        ? `users/${workspaceUser}/workspace/${threadId}/outputs`
        : `users/${workspaceUser}/workspace/outputs`;
      const env = loadEnv();
      const absDir = join(env.root, "agents", agentSlug, relDir);
      await mkdir(absDir, { recursive: true });

      const manager = await getManager(toolCallThreadId(context));
      try {
        return args.ref
          ? await downloadViaClick(manager, args.ref, args.filename, absDir, relDir)
          : await downloadViaFetch(manager, args.url!, args.filename, absDir, relDir);
      } catch (error) {
        return {
          success: false,
          hint: `Download failed: ${(error as Error).message}`,
        };
      }
    },
  }) as ReturnType<typeof createTool>;
}

async function downloadViaClick(
  manager: BrowserManagerLike,
  ref: string,
  filenameOverride: string | undefined,
  absDir: string,
  relDir: string,
): Promise<Record<string, unknown>> {
  const page = manager.getPage();
  const locator = manager.getLocator(ref);
  // Arm the listener BEFORE clicking — the event can fire faster than a
  // second await could attach.
  const pending = page.waitForEvent("download", { timeout: DOWNLOAD_EVENT_TIMEOUT_MS });
  // A timeout that fires while the click below is still in flight would be an
  // unhandled rejection; the real await (with its catch) happens just after.
  pending.catch(() => undefined);
  await locator.click({ timeout: 10_000 });
  let download: DownloadLike;
  try {
    download = await pending;
  } catch {
    return {
      success: false,
      hint: `Clicking ${ref} did not start a download within ${DOWNLOAD_EVENT_TIMEOUT_MS / 1000}s. If the click opened the file in the browser instead (common for PDFs), call browser_download again with that file's \`url\` — find it via browser_snapshot or browser_evaluate. If the page changed some other way, take a fresh snapshot.`,
    };
  }
  const filename = safeDownloadFilename(filenameOverride ?? download.suggestedFilename());
  const finalName = unclaimedPath(absDir, filename);
  const absPath = join(absDir, finalName);
  await download.saveAs(absPath);
  const saved = await stat(absPath);
  if (saved.size > MAX_DOWNLOAD_BYTES) {
    await unlink(absPath).catch(() => undefined);
    return {
      success: false,
      hint: `The file is ${Math.round(saved.size / 1024 / 1024)} MB, over the ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB limit — it was not kept.`,
    };
  }
  return savedResult(relDir, finalName, saved.size);
}

async function downloadViaFetch(
  manager: BrowserManagerLike,
  url: string,
  filenameOverride: string | undefined,
  absDir: string,
  relDir: string,
): Promise<Record<string, unknown>> {
  const page = manager.getPage();
  const response = await page.request.get(url, { timeout: URL_FETCH_TIMEOUT_MS });
  if (!response.ok()) {
    return {
      success: false,
      hint: `The server answered HTTP ${response.status()} for that URL. If the file needs a signed-in session, make sure you are signed in on this site first; if the URL came from a snapshot, it may be expired or need the click path (\`ref\`) instead.`,
    };
  }
  const headers = response.headers();
  const declaredLength = Number(headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_DOWNLOAD_BYTES) {
    return {
      success: false,
      hint: `The file is ${Math.round(declaredLength / 1024 / 1024)} MB, over the ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB limit.`,
    };
  }
  const body = await response.body();
  if (body.length > MAX_DOWNLOAD_BYTES) {
    return {
      success: false,
      hint: `The file is ${Math.round(body.length / 1024 / 1024)} MB, over the ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB limit.`,
    };
  }
  const filename = safeDownloadFilename(
    filenameOverride ??
      filenameFromContentDisposition(headers["content-disposition"]) ??
      filenameFromUrl(url),
  );
  const finalName = unclaimedPath(absDir, filename);
  const absPath = join(absDir, finalName);
  await writeBuffer(absPath, body);
  return savedResult(relDir, finalName, body.length);
}

function savedResult(relDir: string, filename: string, bytes: number): Record<string, unknown> {
  const path = `${relDir}/${filename}`;
  return {
    success: true,
    path,
    filename,
    bytes,
    hint: `Saved. Reference it as \`${path}\` in your reply — the chat turns workspace paths into clickable preview cards — and it now shows in the workspace panel.`,
  };
}

function writeBuffer(path: string, body: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = createWriteStream(path);
    stream.on("error", reject);
    stream.on("finish", resolve);
    stream.end(body);
  });
}
