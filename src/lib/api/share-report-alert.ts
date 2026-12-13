import { serverEnv } from "@/env";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { parseAlertRecipients } from "@/lib/observability/alert-email-content";

import { buildShareReportAlert, type ShareReportAlertInput } from "./share-report-content";

/** A report must not hold up the visitor's answer for long. */
const SEND_TIMEOUT_MS = 8_000;

/**
 * Tell us a shared file was reported, by the same lane as the platform-wide
 * alert (`ALERT_EMAIL_TO`, Resend: docs/observability.md). Never throws, and
 * does nothing without recipients or Resend, as `sendPlatformWideAlertEmail`.
 */
export async function sendShareReportAlert(input: ShareReportAlertInput): Promise<{ sent: boolean; reason?: string }> {
  const env = serverEnv();
  const to = parseAlertRecipients(env.alertEmailTo);
  if (to.length === 0) return { sent: false, reason: "ALERT_EMAIL_TO not set" };
  if (!env.resendApiKey || !env.resendFromEmail) return { sent: false, reason: "Resend not configured" };
  try {
    await sendTransactionalEmail({ to, ...buildShareReportAlert(input), timeoutMs: SEND_TIMEOUT_MS });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
