// LINE Official Account follower roster — runtime side.
//
// The control plane owns the roster (`line_followers`); the runtime is the
// only place that sees LINE's webhook events, so it is the only place that can
// populate it. This module is the thin client for both directions:
//
//   * `recordLineFollower` — the observation sink, called from the adapter's
//     webhook loop for follow / unfollow / message events.
//   * `listLineFollowers` / `resolveLineRecipients` — the reads behind the
//     `line_followers` and `line_push` agent tools.
//
// Recording is deliberately best-effort and never throws: a roster write must
// not be able to break message delivery. It runs off the webhook ack path
// (`waitUntil`), so a slow control plane cannot push the webhook response past
// LINE's timeout either.

import { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

const RECORD_TIMEOUT_MS = 5000;

export type LineFollowerEvent = "follow" | "unfollow" | "message";

export type LineFollowerObservation = {
  agentSlug: string;
  lineUserId: string;
  displayName?: string | null;
  event: LineFollowerEvent;
};

/** Sink signature the adapter is constructed with (swappable in tests). */
export type LineFollowerRecorder = (observation: LineFollowerObservation) => Promise<void>;

/** Control-plane-backed recorder (the default outside tests). */
export async function recordLineFollower(observation: LineFollowerObservation): Promise<void> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return;
  try {
    const response = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/line/followers/record`,
      env.gatewaySecret,
      {
        tenantId: env.tenantId,
        agentSlug: observation.agentSlug,
        lineUserId: observation.lineUserId,
        ...(observation.displayName ? { displayName: observation.displayName } : {}),
        event: observation.event,
      },
      { timeoutMs: RECORD_TIMEOUT_MS },
    );
    if (!response.ok) {
      console.warn(
        `[line-followers] could not record ${observation.event} for agent ${observation.agentSlug} (HTTP ${response.status})`,
      );
    }
  } catch (err) {
    console.warn(
      `[line-followers] could not record ${observation.event} for agent ${observation.agentSlug}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

export type LineFollower = {
  ref: string;
  name: string | null;
  status: string;
  /** Email of the workspace member this follower paired with, if any. */
  member: string | null;
  followedAt: string | null;
  lastSeenAt: string | null;
};

export async function listLineFollowers(
  agentSlug: string,
  options?: { includeBlocked?: boolean },
): Promise<{ followers: LineFollower[]; total: number; truncated: boolean }> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    throw new Error(
      "The LINE follower roster is not configured: APP_URL is not set. Redeploy the runtime with the current provisioning.",
    );
  }
  const response = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/line/followers/list`,
    env.gatewaySecret,
    {
      tenantId: env.tenantId,
      agentSlug,
      ...(options?.includeBlocked ? { includeBlocked: true } : {}),
    },
  );
  const body = (await response.json().catch(() => null)) as {
    followers?: unknown;
    total?: unknown;
    truncated?: unknown;
    error?: unknown;
  } | null;
  if (!response.ok) {
    throw new Error(
      `Could not read the LINE follower roster (HTTP ${response.status}): ${
        typeof body?.error === "string" ? body.error : "unknown error"
      }`,
    );
  }
  const followers = Array.isArray(body?.followers) ? (body.followers as LineFollower[]) : [];
  return {
    followers,
    total: typeof body?.total === "number" ? body.total : followers.length,
    truncated: body?.truncated === true,
  };
}

export type LineRecipient = { ref: string; lineUserId: string; name: string | null };

export async function resolveLineRecipients(
  agentSlug: string,
  target: { refs?: string[]; all?: boolean },
  textLength: number,
): Promise<{
  recipients: LineRecipient[];
  skipped: Array<{ ref: string; reason: string }>;
  truncated: boolean;
  maxRecipients: number;
}> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    throw new Error(
      "line_push is not configured: APP_URL is not set. Redeploy the runtime with the current provisioning.",
    );
  }
  const response = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/line/followers/resolve`,
    env.gatewaySecret,
    {
      tenantId: env.tenantId,
      agentSlug,
      ...(target.all ? { all: true } : { refs: target.refs ?? [] }),
      textLength,
    },
  );
  const body = (await response.json().catch(() => null)) as {
    recipients?: unknown;
    skipped?: unknown;
    truncated?: unknown;
    maxRecipients?: unknown;
    error?: unknown;
  } | null;
  if (!response.ok) {
    throw new Error(
      `line_push could not resolve recipients (HTTP ${response.status}): ${
        typeof body?.error === "string" ? body.error : "unknown error"
      }`,
    );
  }
  return {
    recipients: Array.isArray(body?.recipients) ? (body.recipients as LineRecipient[]) : [],
    skipped: Array.isArray(body?.skipped)
      ? (body.skipped as Array<{ ref: string; reason: string }>)
      : [],
    truncated: body?.truncated === true,
    maxRecipients: typeof body?.maxRecipients === "number" ? body.maxRecipients : 500,
  };
}
