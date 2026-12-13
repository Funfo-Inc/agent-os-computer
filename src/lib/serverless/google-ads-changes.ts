import "server-only";

import {
  checkPreview,
  mutateOperations,
  parseGoogleAdsChanges,
  readStateRows,
  recommendationChanges,
  reviewChanges,
  signPreview,
  stateQueries,
  type GoogleAdsChange,
  type PreviewBinding,
  type ResourceState,
  type ReviewedChange,
} from "@/lib/google-ads/changes";

import {
  GOOGLE_ADS_API_BASE,
  authHeaders,
  googleFetch,
  withAccessLevelHint,
  type GoogleAdsApiResult,
  type GoogleAdsAuth,
} from "./google-ads-api";
import { requireSigningKey } from "./crypto";
import type { GoogleAdsCredentialScope } from "./google-ads-oauth";

/**
 * Previewing and applying a set of Google Ads changes for an agent
 * (`/api/runtime/google-ads/api`, ops `preview_changes` / `apply_changes`).
 * What may change, the limits, and the review live in
 * src/lib/google-ads/changes.ts; this file reads the account and talks to
 * Google.
 *
 * Preview reads the current state of everything the set touches (one GAQL
 * search per kind), reviews each change, and, when every change may go
 * ahead, has Google check the operations with `validateOnly` (nothing
 * changes; recommendations have no such check). It returns the reviewed set
 * and a token signed over the set and that state. Apply does the same reads
 * again, refuses unless the token matches (same set, unchanged account, within
 * the hour), then sends the operations in one atomic `googleAds:mutate`
 * (`partialFailure: false`: all or nothing), then applies or dismisses the
 * recommendations, which Google takes only through their own endpoints.
 */

type Scope = GoogleAdsCredentialScope;

export type GoogleAdsChangeInput = {
  customerId: string;
  loginCustomerId: string | null;
  changes: unknown;
};

export type GoogleAdsPreview = {
  customerId: string;
  /** Every change may go ahead and Google's own check passed: show it, ask, and apply with the token. */
  ready: boolean;
  changes: ReviewedChange[];
  /** Google's `validateOnly` check of the operations: run only when every change passed the review. */
  googleCheck: "passed" | "failed" | "not_run";
  googleErrors: string[];
  /** For `apply_changes`, when `ready`. */
  previewToken: string | null;
};

export type GoogleAdsApplied = {
  customerId: string;
  applied: { number: number; resource: string | null }[];
  /** Changes that did not go through (recommendations only: the rest is all or nothing). */
  failed: { number: number; error: string }[];
};

function previewSecret(): string {
  return `${requireSigningKey()}:google-ads-preview`;
}

function refused<T>(
  code: "bad_request" | "refused" | "preview_mismatch" | "not_allowed",
  error: string,
  googleErrors: string[] = [],
): GoogleAdsApiResult<T> {
  return { ok: false, code, error, googleErrors };
}

type Reviewed = {
  auth: GoogleAdsAuth;
  changes: GoogleAdsChange[];
  reviewed: ReviewedChange[];
};

/** Parse the set, read the current state of what it touches, and review it. */
async function review(tenantId: string, scope: Scope, input: GoogleAdsChangeInput): Promise<GoogleAdsApiResult<Reviewed>> {
  const parsed = parseGoogleAdsChanges(input.customerId, input.changes);
  if (!parsed.ok) return refused("bad_request", parsed.error);
  const auth = await authHeaders(tenantId, scope, input.loginCustomerId);
  if (!auth.ok) return auth;
  const states = new Map<string, ResourceState>();
  for (const { kind, query } of stateQueries(parsed.changes)) {
    const res = await googleFetch<{ results?: unknown[] }>(
      `${GOOGLE_ADS_API_BASE}/customers/${input.customerId}/googleAds:search`,
      {
        method: "POST",
        headers: { ...auth.data.headers, "content-type": "application/json" },
        body: JSON.stringify({ query }),
      },
    );
    if (!res.ok) return withAccessLevelHint(res, auth.data.clientId);
    for (const [name, state] of readStateRows(kind, res.data.results ?? [])) states.set(name, state);
  }
  return { ok: true, data: { auth: auth.data, changes: parsed.changes, reviewed: reviewChanges(parsed.changes, states) } };
}

function mutateUrl(customerId: string): string {
  return `${GOOGLE_ADS_API_BASE}/customers/${customerId}/googleAds:mutate`;
}

async function mutate(
  auth: GoogleAdsAuth,
  customerId: string,
  changes: GoogleAdsChange[],
  validateOnly: boolean,
): Promise<GoogleAdsApiResult<{ number: number; resource: string | null }[]>> {
  const ops = mutateOperations(changes);
  if (ops.length === 0) return { ok: true, data: [] };
  const res = await googleFetch<{ mutateOperationResponses?: Record<string, { resourceName?: string }>[] }>(
    mutateUrl(customerId),
    {
      method: "POST",
      headers: { ...auth.headers, "content-type": "application/json" },
      body: JSON.stringify({
        mutateOperations: ops.map((op) => op.operation),
        partialFailure: false,
        validateOnly,
      }),
    },
  );
  if (!res.ok) return withAccessLevelHint(res, auth.clientId);
  const responses = res.data.mutateOperationResponses ?? [];
  return {
    ok: true,
    data: ops.map((op, i) => {
      const first = Object.values(responses[i] ?? {})[0];
      return { number: op.number, resource: first?.resourceName ?? null };
    }),
  };
}

function binding(tenantId: string, agentId: string, customerId: string, reviewedSet: Reviewed): PreviewBinding {
  return { tenantId, agentId, customerId, changes: reviewedSet.changes, reviewed: reviewedSet.reviewed };
}

/** Review a set of changes and have Google check it, changing nothing. */
export async function previewGoogleAdsChanges(
  tenantId: string,
  scope: Scope,
  input: GoogleAdsChangeInput,
): Promise<GoogleAdsApiResult<GoogleAdsPreview>> {
  if (!scope.agentId) return refused("not_allowed", "Changes are made with an agent's own Google Ads connection.");
  const result = await review(tenantId, scope, input);
  if (!result.ok) return result;
  const { reviewed } = result.data;
  const allOk = reviewed.every((change) => change.ok);
  let googleCheck: GoogleAdsPreview["googleCheck"] = "not_run";
  let googleErrors: string[] = [];
  if (allOk) {
    const check = await mutate(result.data.auth, input.customerId, result.data.changes, true);
    if (check.ok) googleCheck = "passed";
    else if (check.code === "bad_request") {
      googleCheck = "failed";
      googleErrors = check.googleErrors.length ? check.googleErrors : [check.error];
    } else return check;
  }
  const ready = allOk && googleCheck === "passed";
  return {
    ok: true,
    data: {
      customerId: input.customerId,
      ready,
      changes: reviewed,
      googleCheck,
      googleErrors,
      previewToken: ready ? signPreview(previewSecret(), binding(tenantId, scope.agentId, input.customerId, result.data)) : null,
    },
  };
}

type RecommendationResponse = { results?: { resourceName?: string }[] };

/** Apply a previewed set: the same set, against an unchanged account, within the hour. */
export async function applyGoogleAdsChanges(
  tenantId: string,
  scope: Scope,
  input: GoogleAdsChangeInput & { previewToken: unknown },
): Promise<GoogleAdsApiResult<GoogleAdsApplied>> {
  if (!scope.agentId) return refused("not_allowed", "Changes are made with an agent's own Google Ads connection.");
  const result = await review(tenantId, scope, input);
  if (!result.ok) return result;
  const blocked = result.data.reviewed.filter((change) => !change.ok);
  if (blocked.length) {
    return refused(
      "refused",
      `Nothing was changed: ${blocked.map((c) => `change ${c.number} ${c.problem}`).join("; ")}. Preview again and show the person the new set.`,
    );
  }
  const check = checkPreview(previewSecret(), input.previewToken, binding(tenantId, scope.agentId, input.customerId, result.data));
  if (!check.ok) {
    const why =
      check.reason === "expired"
        ? "the preview is more than an hour old"
        : check.reason === "malformed"
          ? "preview_token is missing or not one a preview returned"
          : "the set differs from the one previewed, or the account changed since the preview";
    return refused(
      "preview_mismatch",
      `Nothing was changed: ${why}. Preview the set again, show the person the before → after, and apply only once they agree.`,
    );
  }

  const applied = await mutate(result.data.auth, input.customerId, result.data.changes, false);
  if (!applied.ok) return applied;

  const failed: GoogleAdsApplied["failed"] = [];
  const done = [...applied.data];
  const { apply, dismiss } = recommendationChanges(result.data.changes);
  for (const [verb, list] of [
    ["apply", apply],
    ["dismiss", dismiss],
  ] as const) {
    if (!list.length) continue;
    const res = await googleFetch<RecommendationResponse>(
      `${GOOGLE_ADS_API_BASE}/customers/${input.customerId}/recommendations:${verb}`,
      {
        method: "POST",
        headers: { ...result.data.auth.headers, "content-type": "application/json" },
        body: JSON.stringify({ operations: list.map((r) => ({ resourceName: r.resource })), partialFailure: false }),
      },
    );
    if (res.ok) {
      list.forEach((r, i) => done.push({ number: r.number, resource: res.data.results?.[i]?.resourceName ?? r.resource }));
    } else {
      const reason = withAccessLevelHint(res, result.data.auth.clientId);
      const error = reason.ok ? "" : [reason.error, ...reason.googleErrors.slice(0, 3)].join(" ");
      list.forEach((r) => failed.push({ number: r.number, error }));
    }
  }
  done.sort((a, b) => a.number - b.number);
  return { ok: true, data: { customerId: input.customerId, applied: done, failed } };
}
