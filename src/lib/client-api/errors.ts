import { NextResponse } from "next/server";

/**
 * Every refusal of the client API has one shape (docs/client-api.md):
 * `{ "error": { "code", "message" } }` with the matching HTTP status. `code`
 * is what a client's code branches on; `message` is English, for the
 * developer, and never meant for an end user.
 */

export type ClientApiErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "not_found"
  | "agent_not_available"
  | "specialist_not_found"
  | "agent_not_shared"
  | "agent_id_taken"
  | "agent_install_in_progress"
  | "model_key_missing"
  | "computer_update_required"
  | "computer_not_ready"
  | "computer_limit_reached"
  | "turn_ended"
  | "card_closed"
  | "too_large"
  | "attachment_unreadable"
  | "file_not_found"
  | "server_error";

export const CLIENT_API_HEADERS = { "Cache-Control": "no-store" } as const;

export function clientApiError(status: number, code: ClientApiErrorCode, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status, headers: CLIENT_API_HEADERS });
}

export function clientApiJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: CLIENT_API_HEADERS });
}

/** A failure of ours: logged in full, answered without detail. */
export function clientApiFailure(where: string, error: unknown): NextResponse {
  console.error(`[client api] ${where} failed`, error instanceof Error ? error.message : error);
  return clientApiError(500, "server_error", "Something went wrong on our side. The request is safe to retry.");
}
