import "server-only";

import { serverEnv } from "@/env";

type ResendEmailInput = {
  /** A single address, or several (Resend accepts an array). */
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  /**
   * Abort the request after this long. Callers on a cron/serverless budget
   * (the failed-run monitor) set it so a slow Resend can't eat the function's
   * maxDuration; omitted, the fetch has no client-side deadline as before.
   */
  timeoutMs?: number;
};

export async function sendTransactionalEmail({
  to,
  subject,
  html,
  text,
  timeoutMs,
}: ResendEmailInput): Promise<void> {
  const env = serverEnv();
  if (!env.resendApiKey) {
    throw new Error("RESEND_API_KEY is not configured");
  }
  if (!env.resendFromEmail) {
    throw new Error("RESEND_FROM_EMAIL is not configured");
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.resendFromEmail,
      to,
      subject,
      html,
      text,
    }),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      message?: string;
      error?: string;
    } | null;
    throw new Error(body?.message ?? body?.error ?? `Resend HTTP ${res.status}`);
  }
}
