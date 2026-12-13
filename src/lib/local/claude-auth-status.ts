/**
 * What `claude auth status --json` says about the sign-in, reduced to what the
 * Providers page shows. Kept apart from the code that runs the command so it
 * can be tested with no Claude Code installed.
 *
 * Checked against Claude Code 2.1.325. The fields read here:
 * `loggedIn`, `authMethod` ("claude.ai" for a Claude plan), `email`,
 * `subscriptionType` ("pro", "max", "team", …).
 */
export type ClaudeAuthStatus =
  | { signedIn: false }
  | {
      signedIn: true;
      /** A Claude plan, as opposed to an API key or a cloud provider. */
      plan: boolean;
      email: string | null;
      planType: string | null;
    };

export function parseClaudeAuthStatus(stdout: string): ClaudeAuthStatus | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const status = parsed as Record<string, unknown>;
  if (typeof status.loggedIn !== "boolean") return null;
  if (!status.loggedIn) return { signedIn: false };
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
  return {
    signedIn: true,
    plan: status.authMethod === "claude.ai",
    email: text(status.email),
    planType: text(status.subscriptionType),
  };
}

/** "2.1.325 (Claude Code)" -> "2.1.325". */
export function parseCliVersion(stdout: string): string | null {
  return stdout.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] ?? null;
}
