/**
 * Pure content + recipient parsing for the platform-wide alert email.
 *
 * Split from alert-email.ts (which does env + Resend I/O) for the same reason
 * run-failure-summary.ts is pure: the alert's wording and the "who gets it"
 * decision are the parts worth unit-testing, and the Resend module is
 * `server-only` so a plain node test can't import it.
 */
import type { RunFailureSummary } from "./run-failure-summary";

export type AlertEmailContent = { subject: string; text: string; html: string };

/** `ALERT_EMAIL_TO` is comma-separated; blanks and stray spaces are dropped. */
export function parseAlertRecipients(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((address) => address.trim())
    .filter((address) => address.length > 0);
}

export function buildPlatformWideAlert(input: {
  summary: RunFailureSummary;
  windowMinutes: number;
  appUrl?: string | null;
}): AlertEmailContent {
  const { summary, windowMinutes, appUrl } = input;

  const subject =
    `[agent-os] PLATFORM-WIDE: ${summary.totalFailed} failed run(s) ` +
    `across ${summary.tenantsAffected} tenants`;

  const perTenant = summary.tenants.map((tenant) => {
    const samples = tenant.sampleErrors.length
      ? tenant.sampleErrors.map((error) => `      - ${error}`).join("\n")
      : "      (no error message recorded)";
    return `  ${tenant.tenantId}: ${tenant.failedCount} failed\n${samples}`;
  });

  const text = [
    `Background runs are failing across ${summary.tenantsAffected} tenants ` +
      `(${summary.totalFailed} runs in the last ${windowMinutes} minutes).`,
    "",
    "Three or more tenants at once usually means a bad runtime image rollout,",
    "a provider outage, or a control-plane regression — not one tenant's",
    "broken agent.",
    "",
    "Per tenant:",
    ...perTenant,
    "",
    "Triage: docs/runtime-debugging.md. Current fleet state:",
    `  ${appUrl ?? "$APP_URL"}/api/internal/cron/run-failure-monitor?minutes=60`,
  ].join("\n");

  const html = `<pre style="font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(
    text,
  )}</pre>`;

  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
