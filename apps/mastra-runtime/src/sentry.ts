/**
 * Optional Sentry error reporting for the per-tenant runtime.
 *
 * Importing this module initializes the SDK as a side effect when SENTRY_DSN
 * is set in the runtime's env (injected at provisioning from the control
 * plane's RUNTIME_SENTRY_DSN by the runtime provider's driver).
 * Every tenant VM reports into the same Sentry project, tagged with its
 * TENANT_ID, so one dashboard answers "is this failing for one tenant or the
 * whole fleet?". Without a DSN every helper here is a no-op, so the runtime
 * keeps booting exactly as before in environments that don't monitor.
 *
 * Errors only — tracing stays off so the SDK cost on a tenant box is
 * negligible. Who hears of an issue is Sentry's own alert rules, dashboard
 * config, not code: see docs/observability.md.
 */
import * as Sentry from "@sentry/node";

const dsn = (process.env.SENTRY_DSN ?? "").trim();

export const sentryEnabled = dsn.length > 0;

if (sentryEnabled) {
  Sentry.init({
    dsn,
    environment: (process.env.SENTRY_ENVIRONMENT ?? "").trim() || "production",
    release: (process.env.SENTRY_RELEASE ?? "").trim() || undefined,
    tracesSampleRate: 0,
  });
  Sentry.setTag("service", "mastra-runtime");
  Sentry.setTag("tenant_id", process.env.TENANT_ID ?? "unknown");
}

/** Capture an unexpected exception with optional structured context. */
export function captureRuntimeError(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    if (context) scope.setContext("runtime", context);
    Sentry.captureException(error);
  });
}

/** Capture a notable non-exception condition (e.g. boot crash recovery). */
export function captureRuntimeMessage(
  message: string,
  context?: Record<string, unknown>,
  level: "error" | "warning" = "error",
): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    if (context) scope.setContext("runtime", context);
    Sentry.captureMessage(message, level);
  });
}

/**
 * Capture a background run that finished `failed`. Central funnel for every
 * failure path in background-runs.ts — the error here is usually an
 * LLM/tool-level message string (the run record's `lastError`), not a stack.
 */
export function captureRunFailure(input: {
  runId: string;
  agentSlug: string;
  error: string;
}): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    scope.setTag("agent_slug", input.agentSlug);
    scope.setContext("background_run", {
      runId: input.runId,
      agentSlug: input.agentSlug,
    });
    Sentry.captureMessage(`background run failed: ${input.error}`, "error");
  });
}
