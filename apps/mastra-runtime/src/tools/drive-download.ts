import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { resolveWorkspaceIdentity } from "../workspace.js";
import { describeError, isRecord, readJson, truncate } from "./common.js";

export const DRIVE_DOWNLOAD_TOOL_ID = "drive_download";

/**
 * Same ceiling as chat-attachment staging: a bigger file would fill the
 * volume through a single tool call, and nothing an agent does with a file
 * this large belongs in a workspace copy anyway.
 */
export const MAX_DRIVE_DOWNLOAD_BYTES = 100 * 1024 * 1024;

export const driveDownloadTool = createTool({
  id: DRIVE_DOWNLOAD_TOOL_ID,
  description:
    "Fetch a file from Drive into the agent's workspace by its drive object id, so file tools can work on it. Ids come from a chat attachment manifest, a `<file:…>` chip in a feed post or reply, a drive_upload result another agent handed over via agent_run, or the user. Access follows the calling user: only files that person could download from their Drive resolve here. The file is written into the current thread workspace by default; pass workspacePath to choose the destination.",
  inputSchema: z.object({
    driveObjectId: z
      .string()
      .uuid()
      .describe("The Drive object id to fetch (e.g. from an attachment manifest or a drive_upload result)."),
    workspacePath: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Destination path in the agent's workspace, including the filename (e.g. 'users/alice@example.com/workspace/<thread_id>/input.csv'). Defaults to the current thread workspace with the file's Drive filename.",
      ),
  }),
  outputSchema: z.object({
    workspacePath: z.string(),
    driveObjectId: z.string(),
    filename: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    mimeType: z.string(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error(
        "drive_download is not configured: APP_URL is not set. Redeploy the runtime with the current provisioning.",
      );
    }

    const filesystem = context?.workspace?.filesystem;
    if (!filesystem) {
      throw new Error(
        "drive_download requires a workspace filesystem. The runtime did not provide one for this tool call.",
      );
    }

    const requestContext = context?.requestContext;
    const actingUserId = requestContext?.get("user_id") as string | undefined;
    if (!actingUserId) {
      throw new Error(
        "drive_download could not resolve the calling user. Make sure user_id is set in requestContext (the chat handler does this; non-chat callers must populate it explicitly).",
      );
    }

    const resolveRes = await callAgentOsApi(`${apiUrl}/api/runtime/drive/download`, env.gatewaySecret, {
      tenantId: env.tenantId,
      objectId: input.driveObjectId,
      actingUserId,
      // Trusted execution identity, never a model-supplied tool argument.
      agentSlug: (context?.agent?.agentId as string | undefined) ?? null,
    });
    const resolveBody = await readJson(resolveRes);
    if (resolveRes.status === 404) {
      throw new Error(
        `drive_download: no readable Drive file with id '${input.driveObjectId}' for the calling user. The id must come from this agent computer's Drive, and the user must be allowed to read it.`,
      );
    }
    if (!resolveRes.ok || !isDownloadResponse(resolveBody)) {
      throw new Error(
        `drive_download failed (HTTP ${resolveRes.status}): ${describeError(resolveBody)}`,
      );
    }
    const { object, downloadUrl } = resolveBody;
    if (typeof object.size_bytes === "number" && object.size_bytes > MAX_DRIVE_DOWNLOAD_BYTES) {
      throw new Error(
        `drive_download: '${object.filename}' is ${object.size_bytes} bytes, over the ${MAX_DRIVE_DOWNLOAD_BYTES}-byte workspace-copy cap. Work on a smaller export of the file instead.`,
      );
    }

    const fileRes = await fetch(downloadUrl);
    if (!fileRes.ok) {
      const text = await fileRes.text().catch(() => "");
      throw new Error(
        `drive_download GET from storage failed (HTTP ${fileRes.status}): ${truncate(text, 240)}`,
      );
    }
    const buf = Buffer.from(await fileRes.arrayBuffer());
    if (buf.byteLength > MAX_DRIVE_DOWNLOAD_BYTES) {
      throw new Error(
        `drive_download: '${object.filename}' is ${buf.byteLength} bytes, over the ${MAX_DRIVE_DOWNLOAD_BYTES}-byte workspace-copy cap. Work on a smaller export of the file instead.`,
      );
    }

    const workspacePath = input.workspacePath?.trim() || defaultDestination(requestContext, object.filename);
    await filesystem.writeFile(workspacePath, buf, { recursive: true });

    return {
      workspacePath,
      driveObjectId: object.id,
      filename: object.filename,
      sizeBytes: buf.byteLength,
      mimeType: object.mime_type ?? "application/octet-stream",
    };
  },
});

/**
 * Default landing spot: the same per-thread workspace directory the agent is
 * told to work in, so a fetched file sits next to the work that needs it.
 * Falls back to the per-user workspace (no thread) and finally to a bare
 * `downloads/` dir on identity-less lanes (system/CLI callers that set
 * user_id but no workspace identity fields).
 */
export function defaultDestination(
  requestContext: { get: (key: string) => unknown } | undefined,
  filename: string,
): string {
  const identity = resolveWorkspaceIdentity(requestContext);
  if (!identity) return `downloads/${filename}`;
  const userWorkspace = `users/${identity.workspaceUser}/workspace`;
  return identity.threadId
    ? `${userWorkspace}/${identity.threadId}/${filename}`
    : `${userWorkspace}/${filename}`;
}

type DownloadResponse = {
  object: { id: string; filename: string; mime_type: string | null; size_bytes: number | null };
  downloadUrl: string;
};

function isDownloadResponse(value: unknown): value is DownloadResponse {
  if (!isRecord(value)) return false;
  if (typeof value.downloadUrl !== "string") return false;
  if (!isRecord(value.object)) return false;
  return typeof value.object.id === "string" && typeof value.object.filename === "string";
}
