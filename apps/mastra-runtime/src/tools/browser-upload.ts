import { realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { resolveWorkspaceIdentity } from "../workspace.js";
import {
  scopeAllowsPath,
  workspaceScopeFor,
  workspaceScopingActive,
  type WorkspaceScope,
} from "../workspace-scope.js";
import { toolCallThreadId } from "./browser-thread-tabs.js";

export const BROWSER_UPLOAD_TOOL_ID = "browser_upload";

/**
 * The bridge from the agent computer back into Chromium — the mirror of
 * `browser_download`. Before this tool, a form that wanted a file (a receipt
 * on an expense form, a résumé on an application, a CSV on an importer) was
 * a dead end: the snapshot shows a "Choose file" button, clicking it opens a
 * native file dialog on the virtual display that no tool can operate, and
 * typing a path into a file input is something browsers refuse by design.
 *
 * Playwright sets a file input's files directly, so the tool takes a target
 * and workspace paths and handles both shapes a site can have:
 *
 *  - the target IS the file input (or a label for one): set its files.
 *  - the target is a button or dropzone that opens the picker from script
 *    (the input itself is hidden, so it is not in the snapshot): click it
 *    with the file chooser intercepted and answer the chooser.
 *
 * Which files may leave the box: only regular files under this agent's own
 * root, never a dot-directory (the `.config/` credential homes, the browser
 * profile, `.funfo/` state), and under `users/` only the calling user's
 * folder. Attachments a user sends in chat are staged into that folder, so
 * "upload the file I just sent" works; another member's files, which the
 * workspace instructions already put off-limits, cannot be sent to a site.
 */

/** Same ceiling as attachment staging and `browser_download`. */
export const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;

/** How long to wait for the target element, and for a click to open a chooser. */
const TARGET_TIMEOUT_MS = 10_000;

// Structural slices of Playwright's Page/Locator/FileChooser — the tool only
// needs these members, and fakes in the unit test implement exactly this.
export type FileChooserLike = {
  setFiles(files: string[], options?: { timeout?: number }): Promise<void>;
};
export type UploadLocatorLike = {
  setInputFiles(files: string[], options?: { timeout?: number }): Promise<void>;
  click(options?: { timeout?: number }): Promise<void>;
};
export type UploadPageLike = {
  waitForEvent(event: "filechooser", options?: { timeout?: number }): Promise<FileChooserLike>;
};
export type UploadManagerLike = {
  getPage(): UploadPageLike;
  getLocator(selectorOrRef: string): UploadLocatorLike;
};

export type ResolvedUpload = { abs: string; rel: string; bytes: number };

/**
 * Why a workspace-relative path may not be uploaded, or null when it may.
 * Checked against both the path as given and where its symlinks lead, so a
 * link can't smuggle out what the path itself couldn't name.
 */
function refusal(
  rel: string,
  workspaceUser: string | null,
  scoped?: { scope: WorkspaceScope; agentRoot: string },
): string | null {
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return "it is outside this agent's workspace";
  }
  const segments = rel.split(sep);
  if (segments.some((segment) => segment.startsWith("."))) {
    return "files in hidden folders (sign-ins, browser data, internal state) can't be uploaded";
  }
  if (scoped) {
    return scopeAllowsPath(scoped.scope, scoped.agentRoot, rel, { ancestor: false })
      ? null
      : "it belongs to another person or conversation";
  }
  if (segments[0] === "users" && segments[1] !== workspaceUser) {
    return workspaceUser
      ? "it belongs to another user's folder"
      : "this run has no user, so files in user folders are off-limits";
  }
  return null;
}

/**
 * Resolve one path the model passed (workspace-relative, or an absolute path
 * inside the agent root) to a file that may be uploaded. Exported for the test.
 */
export async function resolveUploadPath(
  agentRoot: string,
  workspaceUser: string | null,
  input: string,
  /** With per-request scoping on: the request's person or conversation. */
  scope?: WorkspaceScope,
): Promise<{ ok: true; file: ResolvedUpload } | { ok: false; hint: string }> {
  const scoped = scope ? { scope, agentRoot } : undefined;
  const trimmed = input.trim();
  const abs = resolve(agentRoot, trimmed);
  const rel = relative(agentRoot, abs);
  const lexical = refusal(rel, workspaceUser, scoped);
  if (lexical) return { ok: false, hint: `\`${trimmed}\` can't be uploaded: ${lexical}.` };

  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    return {
      ok: false,
      hint: `No file at \`${rel}\`. Paths are relative to your workspace root: use the \`raw\` path of a chat attachment, or a file saved under the current thread's workspace.`,
    };
  }
  const followed = refusal(relative(realpathSync(agentRoot), real), workspaceUser, scoped);
  if (followed) {
    return {
      ok: false,
      hint: `\`${rel}\` can't be uploaded: ${followed}. Copy the file into the current thread's workspace first if the user wants it sent.`,
    };
  }
  const info = await stat(real);
  if (!info.isFile()) return { ok: false, hint: `\`${rel}\` is a folder, not a file.` };
  if (info.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      hint: `\`${rel}\` is ${Math.round(info.size / 1024 / 1024)} MB, over the ${MAX_UPLOAD_BYTES / 1024 / 1024} MB upload limit.`,
    };
  }
  return { ok: true, file: { abs: real, rel, bytes: info.size } };
}

type UploadArgs = {
  ref?: string;
  paths?: string[];
};

/**
 * Build the `browser_upload` tool for ONE agent's browser session.
 *
 * `getManager` hands back the calling thread's tabs in that agent's browser
 * (launching it if needed) — injected as a thunk so the unit test can drive
 * the whole tool with a fake manager and a temp dir, no Chromium involved.
 */
export function makeBrowserUploadTool(
  getManager: (threadId?: string) => Promise<UploadManagerLike>,
  agentSlug: string,
): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_UPLOAD_TOOL_ID,
    description:
      "Attach files from this agent computer to a file field on the page. Pass `ref` — the file input, or the page's \"Choose file\" / \"Upload\" button or dropzone, from the latest snapshot — and `paths`, the workspace paths of the files (a chat attachment's `raw` path, or a file you saved or downloaded). Attaching usually doesn't submit anything: press the form's own upload/submit button afterwards.",
    inputSchema: z.object({
      ref: z
        .string()
        .describe(
          "Element ref from the latest snapshot (e.g. @e5) of the file input or the button/dropzone that opens the file picker. If the input is hidden and nothing in the snapshot opens it, pass the CSS selector input[type=file].",
        ),
      paths: z
        .array(z.string())
        .min(1)
        .max(MAX_UPLOAD_FILES)
        .describe(
          "Workspace paths of the files to attach, relative to your workspace root (e.g. users/<user>/workspace/<thread>/attachments/<id>/receipt.pdf). More than one only if the field accepts multiple files.",
        ),
    }),
    execute: async (input: unknown, context: unknown) => {
      const args = (input ?? {}) as UploadArgs;
      if (!args.ref || !args.paths?.length) {
        return {
          success: false,
          hint: "Pass `ref` (the file input or upload button) and `paths` (the files to attach).",
        };
      }
      if (!agentSlug) {
        return {
          success: false,
          hint: "No agent identity on this run — uploads read from an agent's workspace, so they aren't available here.",
        };
      }

      const rc =
        context && typeof context === "object" && "requestContext" in context
          ? (context.requestContext as { get: (key: string) => unknown } | undefined)
          : undefined;
      const workspaceUser = resolveWorkspaceIdentity(rc)?.workspaceUser ?? null;
      const agentRoot = join(loadEnv().root, "agents", agentSlug);

      const files: ResolvedUpload[] = [];
      for (const path of args.paths) {
        const resolved = await resolveUploadPath(
          agentRoot,
          workspaceUser,
          path,
          workspaceScopingActive() ? workspaceScopeFor(rc) : undefined,
        );
        if (!resolved.ok) return { success: false, hint: resolved.hint };
        files.push(resolved.file);
      }

      const manager = await getManager(toolCallThreadId(context));
      try {
        return await attachFiles(manager, args.ref, files);
      } catch (error) {
        return {
          success: false,
          hint: `Upload failed: ${(error as Error).message}`,
        };
      }
    },
  }) as ReturnType<typeof createTool>;
}

/** Playwright's refusals when the target is not itself a file input. */
const NOT_A_FILE_INPUT = /Node is not an HTMLInputElement|Not an input\[type=file\] element/;

async function attachFiles(
  manager: UploadManagerLike,
  ref: string,
  files: ResolvedUpload[],
): Promise<Record<string, unknown>> {
  const locator = manager.getLocator(ref);
  const paths = files.map((file) => file.abs);
  try {
    await locator.setInputFiles(paths, { timeout: TARGET_TIMEOUT_MS });
    return attachedResult(ref, files);
  } catch (error) {
    const message = (error as Error).message ?? "";
    if (/Non-multiple file input/.test(message)) {
      return {
        success: false,
        hint: `${ref} accepts one file at a time. Attach a single file, or call browser_upload once per file if the page lists them separately.`,
      };
    }
    if (!NOT_A_FILE_INPUT.test(message)) throw error;
  }

  // A button or dropzone: click it with the chooser intercepted. Arm the
  // listener BEFORE clicking — the event can fire faster than a second await
  // could attach — and the listener is what keeps the native dialog from
  // opening at all.
  const pending = manager.getPage().waitForEvent("filechooser", { timeout: TARGET_TIMEOUT_MS });
  // A timeout that fires while the click below is still in flight would be an
  // unhandled rejection; the real await (with its catch) happens just after.
  pending.catch(() => undefined);
  await locator.click({ timeout: TARGET_TIMEOUT_MS });
  let chooser: FileChooserLike;
  try {
    chooser = await pending;
  } catch {
    return {
      success: false,
      hint: `Clicking ${ref} did not open a file picker. Point \`ref\` at the file input itself or at the button/dropzone that says "Choose file", "Upload" or similar; if the input is hidden, pass the CSS selector input[type=file] as \`ref\`.`,
    };
  }
  try {
    await chooser.setFiles(paths, { timeout: TARGET_TIMEOUT_MS });
  } catch (error) {
    const message = (error as Error).message ?? "";
    if (/Non-multiple file input/.test(message)) {
      return {
        success: false,
        hint: `The picker ${ref} opens accepts one file at a time. Attach a single file per call.`,
      };
    }
    throw error;
  }
  return attachedResult(ref, files);
}

function attachedResult(ref: string, files: ResolvedUpload[]): Record<string, unknown> {
  return {
    success: true,
    attached: files.map((file) => ({ path: file.rel, filename: basename(file.rel), bytes: file.bytes })),
    hint: `Attached ${files.length === 1 ? "the file" : `${files.length} files`} to ${ref}. Most forms only send it once you press their upload/submit button — take a fresh browser_snapshot to confirm the page shows the file before moving on.`,
  };
}
