"use client";

import { useEffect } from "react";

import * as Sentry from "@sentry/browser";

/**
 * Root error boundary. React swallows render errors before they reach
 * `window.onerror`, so without an explicit capture here they would never
 * reach Sentry (init in `src/instrumentation-client.ts`; captureException
 * is a safe no-op when no DSN is configured). Renders its own <html>/<body>
 * because it replaces the root layout when it trips.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          display: "flex",
          minHeight: "100vh",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ textAlign: "center", maxWidth: "24rem", padding: "1rem" }}>
          <h2 style={{ marginBottom: "0.5rem" }}>Something went wrong</h2>
          <p style={{ color: "#666", marginBottom: "1rem" }}>
            The error has been reported. Please try again.
          </p>
          <button
            onClick={reset}
            style={{
              padding: "0.5rem 1.25rem",
              borderRadius: "0.375rem",
              border: "1px solid #ccc",
              background: "#fff",
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
