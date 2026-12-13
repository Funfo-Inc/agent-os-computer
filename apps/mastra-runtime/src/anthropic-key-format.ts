/**
 * What an Anthropic API key looks like: `sk-ant-` and then letters, digits,
 * `_` and `-` only (`sk-ant-api03-…`, `sk-ant-admin01-…`). Anything else is not
 * a key, and some of it cannot even go in a request header: a person once
 * saved a document title there, and Node threw on `x-api-key`, so every call
 * failed as a server error that Claude Code kept retrying for minutes.
 *
 * No imports, so the web app's check (src/lib/models/provider-key-format.ts)
 * can be tested against this one.
 */
export const ANTHROPIC_API_KEY_RE = /^sk-ant-[A-Za-z0-9_-]+$/;
