/**
 * Next.js instrumentation hooks (loaded once per server boot).
 *
 * `register` initializes server-side Sentry; `onRequestError` is Next's
 * funnel for every uncaught error in route handlers, server components, and
 * server actions. Both are Node-runtime-gated with dynamic imports so the
 * edge bundle (which also evaluates this file) never pulls in @sentry/node.
 */
import type { Instrumentation } from "next";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initControlPlaneSentry } = await import(
      "@/lib/observability/sentry-server"
    );
    initControlPlaneSentry();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureRequestError } = await import(
      "@/lib/observability/sentry-server"
    );
    captureRequestError(error, request, context);
  }
};
