/**
 * Server-side Sentry for the control plane.
 *
 * Initialized from `src/instrumentation.ts` at server boot (Node runtime
 * only). Reads `process.env` directly instead of `serverEnv()` on purpose:
 * instrumentation runs before any request path, and error reporting should
 * come up even when the rest of the env is misconfigured — a misconfigured
 * deploy is exactly what we want reported.
 *
 * No DSN → every export is a no-op, so local dev and CI need no setup.
 * Who hears of an issue is Sentry's own alert rules, dashboard config: see
 * docs/observability.md.
 */
import * as Sentry from "@sentry/node";

import type { Instrumentation } from "next";

let enabled = false;

export function initControlPlaneSentry(): void {
  const dsn = (process.env.SENTRY_DSN ?? "").trim();
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment:
      (process.env.SENTRY_ENVIRONMENT ?? "").trim() ||
      process.env.VERCEL_ENV ||
      process.env.NODE_ENV ||
      "development",
    release: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
    tracesSampleRate: 0,
  });
  Sentry.setTag("service", "control-plane");
  enabled = true;
}

/**
 * Report an error a route HANDLED, so it still reaches Sentry.
 *
 * `captureRequestError` only sees what escapes a handler. An error a route
 * catches and turns into a 500 response is invisible by comparison — it never
 * throws, so nothing reports it, and the only trace left is whatever the
 * caller chose to log about the status code. That is how a Drive registration
 * failure went undiagnosable on 2026-09-14: a receipt photo silently lost its
 * full-resolution copy and the reason was never recorded anywhere.
 *
 * Use this where a caught error means something is actually wrong, rather
 * than for expected rejections (validation, auth) that are part of the API.
 */
export function captureHandledError(
  error: unknown,
  context: { route: string; tags?: Record<string, string> },
): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    scope.setTag("route_path", context.route);
    scope.setTag("handled", "true");
    for (const [key, value] of Object.entries(context.tags ?? {})) {
      scope.setTag(key, value);
    }
    Sentry.captureException(error);
  });
}

/**
 * The browser went away before the response finished: it closed the tab,
 * moved to another chat, or aborted its own fetch. Next aborts `request.signal`
 * with a `ResponseAborted` error, and a handler that passed the signal on (the
 * chat run snapshot does, to stop reading the run's log) rejects with it. No
 * one is left to answer, so it is not an error.
 */
export function isClientGone(error: unknown): boolean {
  return error instanceof Error && error.name === "ResponseAborted";
}

/** Next.js `onRequestError` hook body — captures with route context. */
export function captureRequestError(
  ...[error, request, context]: Parameters<Instrumentation.onRequestError>
): void {
  if (!enabled || isClientGone(error)) return;
  Sentry.withScope((scope) => {
    scope.setTag("route_path", context.routePath);
    scope.setTag("router_kind", context.routerKind);
    scope.setContext("request", {
      path: request.path,
      method: request.method,
      routeType: context.routeType,
      renderSource: context.renderSource,
    });
    Sentry.captureException(error);
  });
}
