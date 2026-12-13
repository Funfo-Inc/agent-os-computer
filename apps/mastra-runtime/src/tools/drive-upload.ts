import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { describeError, isRecord, readJson, truncate } from "./common.js";

export const DRIVE_UPLOAD_TOOL_ID = "drive_upload";

export const driveUploadTool = createTool({
  id: DRIVE_UPLOAD_TOOL_ID,
  description:
    "Upload a file from the agent's workspace into the calling user's Drive. Use this to publish artifacts the user should see in their Drive UI. The agent provides the workspace path of a file it has already written, plus a Drive-relative folder path that will be auto-created.",
  inputSchema: z.object({
    workspacePath: z
      .string()
      .min(1)
      .describe(
        "Path to the file in the agent's workspace (e.g. 'users/alice@example.com/workspace/paypay-soufuri/archive/2026-04/csv/file.csv'). The file must already exist — write it via the workspace filesystem tool first.",
      ),
    parentFolderPath: z
      .string()
      .min(1)
      .describe(
        "Slash-separated Drive folder path under the user's tenant root, e.g. 'Agent outputs/paypay-soufuri/2026-04/csv'. Each missing segment is auto-created. Owned by the calling user.",
      ),
    filename: z
      .string()
      .min(1)
      .optional()
      .describe("Override the leaf filename in Drive. Defaults to the basename of workspacePath."),
    mimeType: z
      .string()
      .min(1)
      .optional()
      .describe("MIME type of the file. Defaults to the type inferred from the extension."),
  }),
  outputSchema: z.object({
    driveObjectId: z.string().uuid(),
    parentFolderId: z.string().uuid(),
    filename: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    mimeType: z.string(),
    downloadUrl: z.string().url(),
    downloadUrlExpiresAt: z.string(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error(
        "drive_upload is not configured: APP_URL is not set on this agent computer.",
      );
    }

    const filesystem = context?.workspace?.filesystem;
    if (!filesystem) {
      throw new Error(
        "drive_upload requires a workspace filesystem. The runtime did not provide one for this tool call.",
      );
    }
    const workspace: WorkspaceLike = { filesystem };

    const requestContext = context?.requestContext;
    const ownerUserId = requestContext?.get("user_id") as string | undefined;
    if (!ownerUserId) {
      throw new Error(
        "drive_upload could not resolve the calling user. Make sure user_id is set in requestContext (the chat handler does this; non-chat callers must populate it explicitly).",
      );
    }

    const agentSlug = (context?.agent?.agentId as string | undefined) ?? null;

    const buf = await readWorkspaceFile(workspace, input.workspacePath);
    const filename = input.filename?.trim() || basenameSafe(input.workspacePath);
    if (!filename) {
      throw new Error("drive_upload could not derive a filename from workspacePath.");
    }
    const mimeType = input.mimeType?.trim() || inferMimeType(filename) || "application/octet-stream";

    const parentSegments = splitFolderPath(input.parentFolderPath);
    if (parentSegments.length === 0) {
      throw new Error("drive_upload requires a non-empty parentFolderPath.");
    }

    const initRes = await callAgentOsApi(`${apiUrl}/api/runtime/drive/init`, env.gatewaySecret, {
      tenantId: env.tenantId,
      ownerUserId,
      agentSlug,
      parentSegments,
      filename,
      mimeType,
      sizeBytes: buf.byteLength,
    });
    const initBody = await readJson(initRes);
    if (!initRes.ok || !isInitResponse(initBody)) {
      throw new Error(`drive_upload init failed (HTTP ${initRes.status}): ${describeError(initBody)}`);
    }
    const { object, uploadUrl } = initBody;

    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      body: buf,
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(buf.byteLength),
      },
    });
    if (!putRes.ok) {
      const text = await putRes.text().catch(() => "");
      throw new Error(`drive_upload PUT to R2 failed (HTTP ${putRes.status}): ${truncate(text, 240)}`);
    }

    const finalizeRes = await callAgentOsApi(`${apiUrl}/api/runtime/drive/finalize`, env.gatewaySecret, {
      tenantId: env.tenantId,
      objectId: object.id,
    });
    const finalizeBody = await readJson(finalizeRes);
    if (!finalizeRes.ok || !isFinalizeResponse(finalizeBody)) {
      throw new Error(
        `drive_upload finalize failed (HTTP ${finalizeRes.status}): ${describeError(finalizeBody)}`,
      );
    }
    const { object: finalObject, downloadUrl, downloadUrlExpiresAt } = finalizeBody;
    const parentFolderId = object.parent_id ?? finalObject.parent_id;
    if (!parentFolderId) {
      throw new Error("drive_upload finalize response did not include a parent folder id.");
    }
    return {
      driveObjectId: finalObject.id,
      parentFolderId,
      filename: finalObject.filename,
      sizeBytes: finalObject.size_bytes ?? buf.byteLength,
      mimeType: finalObject.mime_type ?? mimeType,
      downloadUrl,
      downloadUrlExpiresAt,
    };
  },
});

type WorkspaceLike = { filesystem: { readFile: (path: string) => Promise<unknown> } };

async function readWorkspaceFile(workspace: WorkspaceLike, path: string): Promise<Buffer> {
  let raw: unknown;
  try {
    raw = await workspace.filesystem.readFile(path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`drive_upload could not read workspace file ${path}: ${message}`);
  }
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (typeof raw === "string") return Buffer.from(raw, "utf8");
  throw new Error(`drive_upload received unexpected file content type from the agent computer filesystem.`);
}

function splitFolderPath(value: string): string[] {
  return value
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function basenameSafe(value: string): string {
  const parts = value.split(/[\\/]+/);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i]?.trim();
    if (part) return part;
  }
  return "";
}

const MIME_BY_EXT: Record<string, string> = {
  csv: "text/csv",
  json: "application/json",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  txt: "text/plain",
  md: "text/markdown",
  xml: "application/xml",
  html: "text/html",
  zip: "application/zip",
};

function inferMimeType(filename: string): string | null {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return null;
  const ext = filename.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? null;
}

type InitResponse = { object: { id: string; parent_id: string | null }; uploadUrl: string };
type FinalizeResponse = {
  object: { id: string; filename: string; parent_id: string | null; size_bytes: number | null; mime_type: string | null };
  downloadUrl: string;
  downloadUrlExpiresAt: string;
};

function isInitResponse(value: unknown): value is InitResponse {
  if (!isRecord(value)) return false;
  if (typeof value.uploadUrl !== "string") return false;
  if (!isRecord(value.object)) return false;
  return typeof value.object.id === "string";
}

function isFinalizeResponse(value: unknown): value is FinalizeResponse {
  if (!isRecord(value)) return false;
  if (typeof value.downloadUrl !== "string") return false;
  if (typeof value.downloadUrlExpiresAt !== "string") return false;
  if (!isRecord(value.object)) return false;
  return typeof value.object.id === "string" && typeof value.object.filename === "string";
}
