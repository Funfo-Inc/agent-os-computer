/**
 * Browser-side Sentry (loaded by Next before any app code runs in the
 * client bundle). Complements the server-side setup in
 * `src/instrumentation.ts`: window errors and unhandled promise rejections
 * are captured by the SDK's default integrations; React render errors are
 * captured explicitly in `src/app/global-error.tsx`, because React error
 * boundaries swallow them before they reach `window.onerror`.
 *
 * `NEXT_PUBLIC_SENTRY_DSN` is inlined at build time (it must be referenced
 * statically, not via a helper) — unset means no SDK init and no reporting,
 * same contract as the server side. Errors only; tracing stays off.
 */
import * as Sentry from "@sentry/browser";

const dsn = (process.env.NEXT_PUBLIC_SENTRY_DSN ?? "").trim();

/**
 * Browser errors that are not bugs, so they are not reported. An entry matches
 * any error whose message contains it. Each one says what raises it, so a
 * later reader can tell when it no longer applies.
 */
const IGNORED_ERRORS = [
  // The browser's rejection when one view transition is cut short by the next:
  // a double-click on a picture in a sent message, or opening and closing its
  // preview quickly. The preview is CopilotKit's (`useLightbox`), which starts
  // the transition and never catches this. The preview still opens and closes;
  // only the zoom animation is lost.
  "Transition was skipped",
  // supabase-js's background token refresh, run from its own `setInterval`
  // (`_autoRefreshTokenTick`), takes the auth lock without waiting. When
  // another auth call has waited 5 s for that lock, it steals it, and the
  // tick's lock request rejects with this raw AbortError, which supabase-js
  // rethrows from the timer where nothing can catch it (@supabase/auth-js
  // 2.104.1, `lib/locks.js`). The refresh it was running still finishes, and
  // the next tick, 30 s later, tries again. Our own reads that lose the same
  // race are handled in `withBrowserAuthUser` (src/lib/supabase/browser.ts).
  "Lock broken by another request with the 'steal' option",
];

if (dsn) {
  Sentry.init({
    dsn,
    ignoreErrors: IGNORED_ERRORS,
    environment:
      (process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "").trim() ||
      process.env.NEXT_PUBLIC_VERCEL_ENV ||
      process.env.NODE_ENV ||
      "development",
    release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || undefined,
    tracesSampleRate: 0,
  });
  Sentry.setTag("service", "control-plane-browser");
}
