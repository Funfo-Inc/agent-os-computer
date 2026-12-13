/**
 * Platform-wide alert email — the paging lane we own outright.
 *
 * This sends the one alert that must reach a person and that Sentry can't
 * give (docs/observability.md): the failed-run monitor's `fatal` tier —
 * background runs failing across ≥3 tenants at once, which reads as a bad
 * image rollout, a provider outage, or a control-plane regression rather than
 * one tenant's misconfigured agent.
 *
 * Deliberately NOT sent for the per-tenant `error` tier: every failed run is
 * already an issue in the runtime-fleet Sentry project with its own alert
 * rule, so emailing those would duplicate an existing lane.
 *
 * It never throws and is a silent no-op without recipients or Resend
 * credentials, so the monitor's happy path needs no guarding.
 */
import { serverEnv } from "@/env";
import { sendTransactionalEmail } from "@/lib/email/resend";

import {
  buildPlatformWideAlert,
  parseAlertRecipients,
} from "./alert-email-content";

import type { RunFailureSummary } from "./run-failure-summary";

export type AlertEmailResult = { sent: boolean; reason?: string };

/** Resend must not eat the cron route's 60s budget. */
const SEND_TIMEOUT_MS = 8_000;

export async function sendPlatformWideAlertEmail(input: {
  summary: RunFailureSummary;
  windowMinutes: number;
}): Promise<AlertEmailResult> {
  const { summary, windowMinutes } = input;
  if (!summary.platformWide) return { sent: false, reason: "not platform-wide" };

  const env = serverEnv();
  const to = parseAlertRecipients(env.alertEmailTo);
  if (to.length === 0) return { sent: false, reason: "ALERT_EMAIL_TO not set" };
  if (!env.resendApiKey || !env.resendFromEmail) {
    return { sent: false, reason: "Resend not configured" };
  }

  const { subject, text, html } = buildPlatformWideAlert({
    summary,
    windowMinutes,
    appUrl: env.appUrl,
  });

  try {
    await sendTransactionalEmail({ to, subject, html, text, timeoutMs: SEND_TIMEOUT_MS });
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
