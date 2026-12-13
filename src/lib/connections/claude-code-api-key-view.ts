/**
 * Could this agent's Claude Code run on the agent computer's Anthropic API key
 * (Settings → Keychain), for a message sent with API key turned on in the
 * model picker? Asked of the agent computer, which keeps both the key and the
 * Keychain's rule for it (apps/mastra-runtime/src/claude-api-relay.ts,
 * `GET /admin/claude-code/api-key`). The server half is claude-code-api-key.ts.
 */
export type ClaudeCodeApiKeyState = {
  /** Claude Code can run on the key now. */
  usable: boolean;
  /** The Keychain has an Anthropic key. */
  keySet: boolean;
  /** The Keychain lets this agent use it. */
  approved: boolean;
  /**
   * What the Keychain holds looks like an Anthropic API key. An agent
   * computer older than 0.358.0 doesn't say, and then it is taken as one.
   */
  keyValid: boolean;
};

/** The agent computer's answer, or null when it isn't one. */
export function parseClaudeCodeApiKey(body: unknown): ClaudeCodeApiKeyState | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (typeof record.usable !== "boolean") return null;
  return {
    usable: record.usable,
    keySet: record.keySet === true,
    approved: record.approved === true,
    keyValid: record.keyValid !== false,
  };
}

/**
 * The Claude Code lane's status with the key's state beside it. The status is
 * the plan's alone: the key is used only for a message sent with API key on,
 * never in place of a missing plan, so it connects nothing.
 */
export function withClaudeCodeApiKey<T extends object>(
  payload: T,
  apiKey: ClaudeCodeApiKeyState | null,
): T & { apiKey: ClaudeCodeApiKeyState | null } {
  return { ...payload, apiKey };
}
