/**
 * How long one attempt of a streaming model request may wait for response
 * headers before outbound-retry-fetch abandons it and tries again.
 *
 * The first attempt keeps a short budget, so a black-holed connection is
 * dropped fast. Each retry then doubles it, up to a cap. A fixed budget failed
 * requests that are slow but healthy: Anthropic sends headers only once it has
 * read the prompt, and with a long context (Claude Sonnet 5.5 on a shopping
 * agent's ~100k-token turns) that took longer than 4 s on every attempt, so the
 * same request timed out eight times in a row and the run failed (a test agent
 * computer, 2026-11-08: 7 of 13 test attempts, three on their first call).
 *
 * Pure; pinned by the tests.
 */
export function attemptTimeoutMsFor(attempt: number, baseMs: number, maxMs: number): number {
  const cap = Math.max(baseMs, maxMs);
  return Math.min(cap, baseMs * 2 ** Math.max(0, Math.trunc(attempt) - 1));
}
