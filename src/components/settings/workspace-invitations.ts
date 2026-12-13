const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function parseInvitationEmails(input: string) {
  const addresses = [...new Set(input.toLowerCase().split(/[\s,;、，；]+/).filter(Boolean))];
  return {
    emails: addresses.filter((email) => EMAIL_RE.test(email)),
    invalidEmails: addresses.filter((email) => !EMAIL_RE.test(email)),
  };
}

export type InvitationSendResult = {
  email: string;
  status: "sent" | "email-failed" | "failed";
  error: string | null;
};

/** Keep requests sequential to avoid bursting the email provider's rate limit. */
export async function sendWorkspaceInvitations(
  emails: string[],
  send: (email: string) => Promise<Response>,
  onResult: (result: InvitationSendResult) => void,
): Promise<InvitationSendResult[]> {
  const results: InvitationSendResult[] = [];
  for (const email of emails) {
    let result: InvitationSendResult;
    try {
      const response = await send(email);
      const body = (await response.json().catch(() => ({}))) as {
        emailSent?: boolean;
        emailError?: string | null;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      result = {
        email,
        status: body.emailSent ? "sent" : "email-failed",
        error: body.emailError ?? null,
      };
    } catch (error) {
      result = {
        email,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      };
    }
    results.push(result);
    onResult(result);
  }
  return results;
}
