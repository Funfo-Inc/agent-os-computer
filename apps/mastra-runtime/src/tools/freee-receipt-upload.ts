import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { connectionPersonFromRequestContext } from "../connection-person.js";
import { callAgentOsApi } from "../tool-http.js";
import { describeError, isRecord, readJson, truncate } from "./common.js";

export const FREEE_RECEIPT_UPLOAD_TOOL_ID = "freee_receipt_upload";

const FREEE_RECEIPTS_URL = "https://api.freee.co.jp/api/1/receipts";

export const FREEE_RECEIPT_UPLOAD_SYSTEM_PROMPT = [
  "freee_receipt_upload uploads a receipt image/PDF (領収書) from your workspace into freee's file box (ファイルボックス) and returns its receipt_id.",
  "It uses the agent computer's separate freee REST connection — NOT the freee MCP (the MCP can't upload files). If it reports the connection isn't set up, tell the user to connect it in Settings → freee (receipts).",
  "Typical flow: get the company_id from the freee MCP (freee_list_companies) → upload the file here → then use the freee MCP (freee_api_put on the expense application) to attach the returned receipt_id to the purchase line.",
].join("\n");

export const freeeReceiptUploadTool = createTool({
  id: FREEE_RECEIPT_UPLOAD_TOOL_ID,
  description:
    "Upload a receipt (領収書) image or PDF from the agent's workspace into freee's file box (ファイルボックス) and return its receipt_id. freee's API requires multipart/form-data, which the freee MCP can't send — use this tool for the upload, then use the freee MCP to link the receipt_id to an expense application. Requires the agent computer's freee REST connection (Settings → freee (receipts)).",
  inputSchema: z.object({
    workspacePath: z
      .string()
      .min(1)
      .describe(
        "Path to the receipt file in the agent's workspace (e.g. 'users/alice@example.com/workspace/<thread>/attachments/<id>/receipt.png'). Must already exist.",
      ),
    companyId: z
      .union([z.number().int().positive(), z.string().min(1)])
      .describe("freee 事業所 (company) id the receipt belongs to. Get it from the freee MCP (freee_list_companies)."),
    description: z.string().max(255).optional().describe("Optional memo for the receipt (description)."),
    issueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Optional issue date in YYYY-MM-DD."),
    mimeType: z.string().min(1).optional().describe("MIME type. Defaults to the type inferred from the file extension."),
  }),
  outputSchema: z.object({
    receiptId: z.number().int(),
    status: z.string().nullable(),
    filename: z.string(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const apiUrl = env.agentOsApiUrl;
    if (!apiUrl) {
      throw new Error("freee_receipt_upload is not configured: APP_URL is not set on this runtime.");
    }
    const filesystem = context?.workspace?.filesystem;
    if (!filesystem) {
      throw new Error("freee_receipt_upload requires a workspace filesystem; the runtime did not provide one.");
    }

    const buf = await readWorkspaceFile(filesystem, input.workspacePath);
    const filename = basenameSafe(input.workspacePath) || "receipt";
    const mimeType = input.mimeType?.trim() || inferMimeType(filename) || "application/octet-stream";

    // Pull a short-lived freee REST access token (refresh token stays on the
    // control plane). 404 ⇒ no connection; 409 ⇒ needs reconnect.
    //
    // Per-agent (docs/plans/per-agent-auth.md): `agent_slug` is injected at
    // tool-bind time by resolveToolsByName, so the mint resolves THIS agent's
    // freee connection first. The person this turn acts for keys their own
    // older per-member row when the agent has none; a turn that names nobody
    // gets no one's (docs/security/connection-fallback.md).
    const agentSlug = context?.requestContext?.get("agent_slug") as string | undefined;
    const ownerUserId = connectionPersonFromRequestContext(context?.requestContext);
    const tokRes = await callAgentOsApi(`${apiUrl}/api/runtime/freee/token`, env.gatewaySecret, {
      tenantId: env.tenantId,
      ...(typeof agentSlug === "string" && agentSlug ? { agentSlug } : {}),
      ...(ownerUserId ? { ownerUserId } : {}),
    });
    const tokBody = await readJson(tokRes);
    if (!tokRes.ok || !isRecord(tokBody) || typeof tokBody.accessToken !== "string") {
      const hint =
        tokRes.status === 404 || tokRes.status === 409
          ? " Connect or reconnect this agent's freee account from its chat page."
          : "";
      throw new Error(`freee_receipt_upload could not get a freee token (HTTP ${tokRes.status}): ${describeError(tokBody)}.${hint}`);
    }

    const form = new FormData();
    form.append("company_id", String(input.companyId));
    if (input.description) form.append("description", input.description);
    if (input.issueDate) form.append("issue_date", input.issueDate);
    form.append("receipt", new Blob([buf], { type: mimeType }), filename);

    let res: Response;
    try {
      res = await fetch(FREEE_RECEIPTS_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${tokBody.accessToken}`, accept: "application/json" },
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      throw new Error(`freee_receipt_upload request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`freee_receipt_upload failed (HTTP ${res.status}): ${truncate(text, 300)}`);
    }
    let body: { receipt?: { id?: number; status?: string | null } };
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error("freee_receipt_upload: freee response was not JSON.");
    }
    const receiptId = body.receipt?.id;
    if (typeof receiptId !== "number") {
      throw new Error("freee_receipt_upload: freee response did not include a receipt id.");
    }
    return { receiptId, status: body.receipt?.status ?? null, filename };
  },
});

async function readWorkspaceFile(
  filesystem: { readFile: (path: string) => Promise<unknown> },
  path: string,
): Promise<Buffer> {
  let raw: unknown;
  try {
    raw = await filesystem.readFile(path);
  } catch (error) {
    throw new Error(
      `freee_receipt_upload could not read workspace file ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (typeof raw === "string") return Buffer.from(raw, "utf8");
  throw new Error("freee_receipt_upload received unexpected file content from the agent computer filesystem.");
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
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  pdf: "application/pdf",
};

function inferMimeType(filename: string): string | null {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return null;
  return MIME_BY_EXT[filename.slice(dot + 1).toLowerCase()] ?? null;
}
