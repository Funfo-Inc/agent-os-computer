/**
 * Domains sandbox curl/wget/python need for official pricing/docs pages after
 * Brave search. A retired provider filtered DNS at L3 — hosts not allow-listed
 * typically fail with "Temporary failure in name resolution", not HTTP 403.
 *
 * Note: `*.openai.com` matches one label only (e.g. `api.openai.com`), not
 * `developers.openai.com` or apex `openai.com`.
 */
export const WEB_PAGE_FETCH_EGRESS_DOMAINS = [
  "ai.google.dev",
  "*.google.dev",
  "openai.com",
  "www.openai.com",
  "api.openai.com",
  "*.openai.com",
  "developers.openai.com",
] as const;
