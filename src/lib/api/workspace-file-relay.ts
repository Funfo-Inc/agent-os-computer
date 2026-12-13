import "server-only";

import { randomUUID } from "node:crypto";

import { serverEnv } from "@/env";
import { isLocalEdition } from "@/lib/local-edition";
import {
  R2PreconditionFailedError,
  copyObject,
  deleteObject,
  presignPut,
} from "@/lib/r2/client";

import { mimeForExtension, readAgentWorkspaceFile } from "./workspace-file-read";
import {
  workspaceFileRelayFinalKey,
  workspaceFileRelayScope,
  workspaceFileRelayTempKey,
} from "./workspace-file-relay-keys";
import { renderAgentWorkspaceFileAsPdf } from "./workspace-file-render-pdf";

/**
 * Move a workspace file's bytes from the agent computer to R2 without them
 * crossing runtime exec.
 *
 * Why: exec is a control channel, not a data path. Measured on a Tokyo
 * runtime, its stdout delivers ~200 KB/s and silently truncates somewhere
 * past ~4 MB — so the old "base64 the file through a node heredoc" read
 * took ~25 s for a 3.7 MB PDF and 500'd on bigger ones, with the browser
 * seeing nothing until the last byte had arrived. The same box pushes the
 * same file to R2 with curl in ~0.6 s (6+ MB/s), and R2 serves it to the
 * browser in a few hundred ms.
 *
 * Two steps, so callers that need a row id before they know the final key
 * (the Drive copy) can interleave their own work:
 *
 *   stage  — presign a PUT to a staging key, exec a script that stats + md5s
 *            the file (or its LibreOffice render) and `curl -T`s it there.
 *   commit — server-side copy staging → final key with `If-Match: <md5>`, so
 *            the served object is provably the bytes the box hashed, then
 *            drop the staging object.
 *
 * The presigned PUT URL rides in the exec script (there is no stdin on the
 * exec channel), which on a shared box is readable from /proc by other
 * uids. That is why the URL only ever targets the throwaway staging key, why
 * it expires in minutes, and why the commit is conditional: a replayed PUT
 * cannot change what the browser is handed — it can only make the copy fail
 * closed with a 409.
 *
 * `relayWorkspaceFile` is the one-shot form for the preview/download route:
 * the final key is content-addressed (see workspace-file-relay-keys.ts) and
 * everything under the prefix is expired by the hourly sweep.
 */

/** Lifetime of the staging PUT URL — generous for a slow egress on a 100 MB file. */
const RELAY_PUT_TTL_SECONDS = 300;

export type WorkspaceFileRelaySource =
  | { kind: "file"; maxBytes: number }
  /** The LibreOffice render of an office document (mode=render-pdf). */
  | { kind: "rendered-pdf" };

export type StagedWorkspaceFile = {
  tempKey: string;
  scope: string;
  size: number;
  md5: string;
  contentType: string;
  modifiedAt: string | null;
  /** render-pdf only: the conversion was served from the box's cache. */
  cached?: boolean;
  /** render-pdf only: byte size of the source document (`size` is the PDF's). */
  sourceSize?: number;
};

export type WorkspaceFileRelayFailure = {
  ok: false;
  status: number;
  error: string;
  /**
   * True when the box→R2 leg itself failed (exec, curl, R2) — the file may
   * well be fine, so a caller can fall back to the exec transfer. False when
   * the file is missing, too large, changed mid-flight, etc.: retrying another
   * way would fail the same.
   */
  transport: boolean;
};

export type StageWorkspaceFileResult =
  | ({ ok: true } & StagedWorkspaceFile)
  | WorkspaceFileRelayFailure;

export type WorkspaceFileRelayResult =
  | ({ ok: true; key: string } & Omit<StagedWorkspaceFile, "tempKey">)
  | WorkspaceFileRelayFailure;

/**
 * `WORKSPACE_FILE_RELAY=off` reverts every caller to the exec transfer.
 *
 * The local edition never relays. Its file store is plain http on this
 * machine (`http://127.0.0.1:55331` in the Mac app), and the agent computer
 * uploads only to an `https://` address (`uploadTarget` in
 * apps/mastra-runtime/src/routes/workspace.ts). It dropped the upload, so
 * every preview there first failed with "no receipt from the agent computer"
 * and then took the fallback anyway. That fallback reads the file over the
 * agent computer's own API, which on one machine is as fast as the relay
 * (measured 2026-12-04 in the Mac app: a 1.15 MB picture in 7-11 ms against
 * 12-14 ms, a 60 MB file in 0.2-0.8 s against 0.3-0.7 s). Making the relay
 * work there would also need the commit's etag check enforced by this app:
 * the Mac app's file store ignores `x-amz-copy-source-if-match`.
 */
export function workspaceFileRelayEnabled(): boolean {
  if (isLocalEdition()) return false;
  return serverEnv().workspaceFileRelay !== "off";
}

function failure(status: number, error: string, transport: boolean): WorkspaceFileRelayFailure {
  return { ok: false, status, error, transport };
}

function classifyScriptError(error: string): WorkspaceFileRelayFailure {
  if (error === "file not found") return failure(404, error, false);
  if (
    error === "file too large for preview" ||
    error === "file too large to convert for preview"
  ) {
    return failure(413, error, false);
  }
  if (
    error === "path escapes agent workspace" ||
    error === "path is a directory" ||
    error === "file type is not convertible to PDF"
  ) {
    return failure(400, error, false);
  }
  if (error.startsWith("relay upload failed")) return failure(502, error, true);
  // Anything else is the box refusing the file itself (e.g. LibreOffice
  // could not convert it) — the exec transfer would hit the same wall.
  return failure(422, error, false);
}

export async function stageWorkspaceFile(input: {
  tenantId: string;
  agentSlug: string;
  filePath: string;
  source: WorkspaceFileRelaySource;
  confinedTo?: string;
}): Promise<StageWorkspaceFileResult> {
  const { tenantId, agentSlug, filePath, source } = input;
  const contentType =
    source.kind === "rendered-pdf" ? "application/pdf" : mimeForExtension(filePath);
  const scope = workspaceFileRelayScope(tenantId, agentSlug, filePath);
  const tempKey = workspaceFileRelayTempKey(scope, randomUUID());
  const url = await presignPut(tempKey, { contentType, expiresIn: RELAY_PUT_TTL_SECONDS });
  const uploadTo = { url, contentType };

  let receipt: {
    error?: string;
    uploaded?: boolean;
    md5?: string;
    size?: number;
    modifiedAt?: string;
    cached?: boolean;
    sourceSize?: number;
  };
  try {
    receipt =
      source.kind === "rendered-pdf"
        ? await renderAgentWorkspaceFileAsPdf(tenantId, agentSlug, filePath, { uploadTo })
        : await readAgentWorkspaceFile(tenantId, agentSlug, filePath, {
            maxBytes: source.maxBytes,
            uploadTo,
            confinedTo: input.confinedTo,
          });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failure(502, `relay upload failed: ${message}`, true);
  }
  if (receipt.error) return classifyScriptError(receipt.error);
  if (!receipt.uploaded || !receipt.md5 || typeof receipt.size !== "number") {
    return failure(502, "relay upload failed: no receipt from the agent computer", true);
  }
  return {
    ok: true,
    tempKey,
    scope,
    size: receipt.size,
    md5: receipt.md5,
    contentType,
    modifiedAt: receipt.modifiedAt ?? null,
    cached: receipt.cached,
    sourceSize: receipt.sourceSize,
  };
}

export async function discardStagedWorkspaceFile(staged: { tempKey: string }): Promise<void> {
  // Best-effort: the sweep expires anything left behind.
  await deleteObject(staged.tempKey).catch((error) => {
    console.warn(
      `[workspace-file-relay] failed to delete staging object ${staged.tempKey}:`,
      error instanceof Error ? error.message : error,
    );
  });
}

export async function commitStagedWorkspaceFile(
  staged: StagedWorkspaceFile,
  finalKey: string,
): Promise<{ ok: true; key: string } | WorkspaceFileRelayFailure> {
  try {
    await copyObject(staged.tempKey, finalKey, { ifMatchEtag: staged.md5 });
  } catch (error) {
    if (error instanceof R2PreconditionFailedError) {
      // The staged bytes are not what the box hashed: the file was being
      // written while we read it, or the PUT URL was replayed. Fail closed.
      await discardStagedWorkspaceFile(staged);
      return failure(409, "file changed during transfer", false);
    }
    const message = error instanceof Error ? error.message : String(error);
    return failure(502, `relay copy failed: ${message}`, true);
  }
  await discardStagedWorkspaceFile(staged);
  return { ok: true, key: finalKey };
}

export async function relayWorkspaceFile(input: {
  tenantId: string;
  agentSlug: string;
  filePath: string;
  source: WorkspaceFileRelaySource;
}): Promise<WorkspaceFileRelayResult> {
  const staged = await stageWorkspaceFile(input);
  if (!staged.ok) return staged;
  const committed = await commitStagedWorkspaceFile(
    staged,
    workspaceFileRelayFinalKey(staged.scope, staged.md5),
  );
  if (!committed.ok) return committed;
  return {
    ok: true,
    key: committed.key,
    scope: staged.scope,
    size: staged.size,
    md5: staged.md5,
    contentType: staged.contentType,
    modifiedAt: staged.modifiedAt,
    cached: staged.cached,
    sourceSize: staged.sourceSize,
  };
}
