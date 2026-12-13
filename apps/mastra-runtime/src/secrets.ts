import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import { normalizeSignInSites } from "./browser-signin-sites.js";
import type { RuntimeEnv } from "./config.js";
import { sharedKeyForEnvKey, sharedKeyUsable } from "./shared-key-policy.js";

export type RuntimeSecretNamespace =
  | "llm"
  | "catalog"
  | "lark"
  | "line"
  | "imessage"
  | "discord"
  | "wechat"
  | "email"
  | "slack"
  | "teams"
  | "browser"
  | "voice"
  | "access";

export type RuntimeSecretStatus = {
  namespace: RuntimeSecretNamespace;
  key: string;
  masked: string;
  length: number;
  updatedAt: string;
  source?: string;
  /**
   * Present ONLY for `BROWSER_META__*` rows: the metadata JSON in the clear.
   * A username/site is an identifier the keychain UI must display, not a
   * secret — every other row stays masked.
   */
  value?: string;
};

type SecretRecord = {
  value: string;
  updatedAt: string;
  source?: string;
};

type SecretPayload = {
  version: 1;
  records: Partial<Record<RuntimeSecretNamespace, Record<string, SecretRecord>>>;
};

type EncryptedFile = {
  version: 1;
  algorithm: "aes-256-gcm";
  kdf: "scrypt";
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
};

export type RuntimeSecretStore = {
  path: string;
  payload: SecretPayload;
};

const ALLOWED_KEYS: Record<RuntimeSecretNamespace, readonly string[] | null> = {
  llm: [
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "BRAVE_SEARCH_API_KEY",
    "EXA_API_KEY",
    "OPENROUTER_API_KEY",
  ],
  // Catalog manifests will make this stricter later; for now allow env-style
  // names so catalog installs can use the same encrypted store foundation.
  catalog: null,
  // Per-tenant Lark/Feishu app credentials, minted by the scan-to-create
  // register flow (registerLarkApp). Applied to process.env so
  // `createLarkAdapter()` and the channels resolver pick them up on reload.
  // The register flow actually writes the PER-AGENT forms `LARK_APP_ID__<slug>`
  // / `LARK_APP_SECRET__<slug>` (see isPerAgentLarkKey); these bare names are
  // the legacy global fallback + the operator-set bot username.
  lark: ["LARK_APP_ID", "LARK_APP_SECRET", "LARK_BOT_USERNAME"],
  // Per-agent LINE Messaging API channel credentials, pasted by the operator
  // through the register flow (line-register.ts). Only the per-agent forms
  // `LINE_CHANNEL_SECRET__<slug>` / `LINE_CHANNEL_ACCESS_TOKEN__<slug>` exist
  // (see isPerAgentLineKey) — LINE has no legacy global slot.
  line: [],
  // Per-agent Photon (iMessage) project credentials, pasted by the operator
  // through the register flow (imessage-register.ts). Only the per-agent
  // forms `PHOTON_PROJECT_ID__<slug>` etc. exist (see isPerAgentImessageKey)
  // — iMessage has no legacy global slot.
  imessage: [],
  // Per-agent Discord bot credentials, pasted by the operator through the
  // register flow (discord-register.ts). Only the per-agent forms
  // `DISCORD_BOT_TOKEN__<slug>` etc. exist (see isPerAgentDiscordKey) — the
  // bare `DISCORD_BOT_TOKEN` names must never be set: the adapter
  // auto-detects them, and one process hosts many agents.
  discord: [],
  // Per-agent WeChat (ClawBot) account, written by the QR login
  // (wechat-register.ts). Only the per-agent forms exist (isPerAgentWechatKey).
  wechat: [],
  // Per-agent AgentMail account, pasted by the operator through the register
  // flow (email-register.ts). Only the per-agent forms exist (isPerAgentEmailKey).
  email: [],
  voice: [],
  // Per-agent Microsoft Teams bot credentials, pasted by the operator through
  // the register flow (teams-register.ts). Only the per-agent forms
  // `TEAMS_APP_ID__<slug>` etc. exist (see isPerAgentTeamsKey) — Teams has no
  // legacy global slot, and the bare `TEAMS_APP_ID` names must never be set:
  // the adapter auto-detects them from the environment, and one process hosts
  // many agents.
  teams: [],
  // Slack App-Configuration token pairs are PER AGENT now
  // (`SLACK_APP_CONFIG_TOKEN__<SLUG>` / `..._REFRESH_TOKEN__<SLUG>`, see
  // isPerAgentSlackKey). These bare names are the legacy workspace-wide pair
  // kept readable so pre-split runtimes can hand it to the first agent that
  // needs it, and deletable once claimed (slack-config.ts).
  // Deliberately excluded from process.env by shouldApplyToEnv: unlike the
  // Lark/LINE creds above, nothing reads these from the environment (the
  // register flow reads them straight from the store), and this chain can
  // create and delete Slack apps — keep it out of the env that tool calls can
  // read. The namespace also accepts the per-agent keys minted by the register
  // flow (see isPerAgentSlackKey), a subset of which IS env-mirrored.
  slack: ["SLACK_APP_CONFIG_TOKEN", "SLACK_APP_CONFIG_REFRESH_TOKEN"],
  // Website sign-in credentials the browser tools type into a page, one per
  // (agent, label): `BROWSER_CRED__<SLUG>__<LABEL>` (see isBrowserCredentialKey),
  // plus non-secret metadata (`BROWSER_META__*`, a `{username, site}` JSON
  // blob the keychain displays).
  // No bare workspace-wide form exists and none should: a browser profile is
  // per agent, so a password shared across agents would sign in as whoever
  // browsed first.
  //
  // Deliberately NOT env-mirrored (shouldApplyToEnv), for a stronger reason
  // than the Slack pair below: the whole point of this lane is that the value
  // never becomes readable by anything the model can reach. Only
  // `browser_fill_secret` reads it — straight from the store, typed into the
  // page, never returned.
  browser: [],
  // Who may use the shared keys (shared-key-access.ts). Not a secret, but it
  // grants access, so it stays encrypted where an agent's commands can't edit
  // it. Never mirrored into process.env, and not reachable through the
  // generic secret routes (normalizeRuntimeSecretNamespace leaves it out).
  access: ["SHARED_KEY_ACCESS"],
};

const ENV_KEY_RE = /^[A-Z_][A-Z0-9_]*$/;

/**
 * Names no stored secret may take.
 *
 * Most stored secrets are mirrored into the server's own environment
 * (`applyRuntimeSecretsToEnv`), because that is where the SDKs and tools read
 * them. The `catalog` namespace takes any name. So without this list, saving a
 * Keychain entry was a way to reconfigure the server itself: `APP_URL` moves
 * every call to the control plane, gateway secret included, to another host;
 * `FUNFO_FFMPEG` names a program the server runs outside the command sandbox;
 * `PATH`, `LD_PRELOAD` and `NODE_OPTIONS` change what every child process
 * loads. Whoever can save a key includes any admin, and any agent holding a
 * tool that saves one.
 *
 * Reserved here: what the operating system, the shell and the language
 * runtimes read (exact names and prefixes), and what THIS server reads as
 * configuration rather than as a credential. A credential the server reads
 * (`OPENAI_API_KEY`, `VERCEL_TOKEN`, …) is not reserved: storing it is the
 * point. `secrets-reserved-keys.test.ts` scans the source so a newly read
 * name has to be put on one side or the other.
 */
const RESERVED_ENV_KEYS: ReadonlySet<string> = new Set([
  // The process and its shell.
  "PATH", "HOME", "SHELL", "USER", "LOGNAME", "HOSTNAME", "PWD", "OLDPWD",
  "TMPDIR", "TMP", "TEMP", "LANG", "LANGUAGE", "TZ", "IFS", "ENV", "CDPATH", "PS4",
  "PROMPT_COMMAND", "EDITOR", "VISUAL", "PAGER", "BROWSER", "DISPLAY", "XAUTHORITY",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR",
  // What the C library itself reads from the environment and a privileged
  // program must not trust (glibc's own list for setuid programs; every `LD_`
  // name is reserved by prefix below). `GCONV_PATH` names a folder of code
  // any program converting text loads, so a key saved under it ran an agent's
  // file as this server in every such program it started.
  "GCONV_PATH", "GETCONF_DIR", "GLIBC_TUNABLES", "HOSTALIASES", "LOCALDOMAIN", "LOCPATH",
  "MALLOC_TRACE", "NIS_PATH", "NLSPATH", "RESOLV_HOST_CONF", "RES_OPTIONS", "TZDIR",
  // Where traffic goes and which certificates are trusted.
  "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE",
  // Language runtimes and tools that load code or config named by a variable.
  "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PERL5LIB", "PERL5OPT", "RUBYLIB", "RUBYOPT",
  "GIT_SSH", "GIT_SSH_COMMAND", "GIT_EXEC_PATH", "GIT_ASKPASS", "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM", "GH_CONFIG_DIR", "SSH_ASKPASS", "SSH_AUTH_SOCK",
  // This server's own configuration.
  "PORT", "TENANT_ID", "APP_URL", "AUDIT_INGEST_URL", "RUNTIME_PUBLIC_URL",
  "PHOTON_API_URL", "SUBAGENTS_PROTOTYPE", "AGENT_LIST_BENCH", "LARK_CONFIG_HOME",
  "LARKSUITE_CLI_CONFIG_DIR", "LARKSUITE_CLI_DATA_DIR",
  "GOOGLE_BUSINESS_OAUTH_CLIENT_ID", "GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET",
  "SENTRY_DSN", "SENTRY_ENVIRONMENT", "SENTRY_RELEASE",
  "FUNFO_FFMPEG",
  // Where the model SDKs send every request, key and conversation included.
  // (`<PROVIDER>_BASE_URL` is covered by the suffix rule below.)
  "AZURE_OPENAI_ENDPOINT",
  // Where the Slack adapter sends every Web API call, bot token included
  // (`@chat-adapter/slack` reads it when no `apiUrl` is configured).
  "SLACK_API_URL",
  // What the Slack adapter takes as proof that a webhook came from Slack:
  // a request carrying this value in `x-slack-socket-token` skips the
  // signature check. Webhook mode falls back to this variable when no
  // forwarding secret is configured, so a key saved under this name would let
  // anyone who knows it post forged Slack events to an agent.
  "SLACK_SOCKET_FORWARDING_SECRET",
  // Where the Teams adapter sends every reply, the bot's token included
  // (`@chat-adapter/teams` reads it when no `apiUrl` is configured).
  "TEAMS_API_URL",
]);

const RESERVED_ENV_PREFIXES = [
  "LD_", "DYLD_", "NODE_", "NPM_CONFIG_", "BASH_",
  "MASTRA_", "LLM_FETCH_", "LLM_PROXY_", "AGENT_OS_", "PLAYWRIGHT_",
  "DANGEROUSLY_", "FUNFO_GATEWAY_", "FUNFO_SECRET_", "FUNFO_AUDIT_",
  // Telemetry exporters read their destination and headers from these.
  "OTEL_",
] as const;

/**
 * `<PROVIDER>_BASE_URL`: the model router takes the address of any provider
 * from a variable of this shape (`OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`, …),
 * and the OpenAI and Google SDKs read theirs the same way. The provider list
 * is long and grows, so the whole shape is reserved.
 */
const RESERVED_SUFFIXES = ["_BASE_URL"] as const;

/** Credentials that happen to start with a reserved prefix. */
const RESERVED_PREFIX_EXCEPTIONS: ReadonlySet<string> = new Set([
  // npm's registry token, the name the npm CLI and CI systems expect.
  "NODE_AUTH_TOKEN",
]);

/** `FUNFO_<X>_HOME`: the per-tool home directories the server assigns. */
const RESERVED_HOME_RE = /^FUNFO_[A-Z0-9_]*_HOME$/;

/**
 * True when `key` is a name the server or its children read as configuration.
 * Such a key is refused when saved and, if one is already stored, never
 * mirrored into the environment.
 */
export function isReservedEnvKey(key: string): boolean {
  if (RESERVED_ENV_KEYS.has(key)) return true;
  if (RESERVED_PREFIX_EXCEPTIONS.has(key)) return false;
  if (RESERVED_HOME_RE.test(key)) return true;
  if (RESERVED_SUFFIXES.some((suffix) => key.endsWith(suffix))) return true;
  return RESERVED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Settings that ARE saved as keys, because the Keychain is the only place a
 * customer can set them, each with the only values it may take. The value is
 * checked when saved and again before it is mirrored, so one saved earlier
 * with another value stops applying.
 */
const SAVED_SETTING_VALUES: Record<string, readonly string[]> = {
  // The AgentMail region. Any other address would receive every agent's
  // AgentMail key and mail.
  AGENTMAIL_API_URL: ["https://api.agentmail.to", "https://api.agentmail.eu"],
};

/** False when `key` is a saved setting and `value` is not one it may take. */
export function savedSettingAllows(key: string, value: string): boolean {
  const allowed = SAVED_SETTING_VALUES[key];
  return !allowed || allowed.includes(value.trim().replace(/\/+$/, ""));
}

/**
 * The per-agent form of a workspace secret key: `<KEY>__<SLUG>`, the same
 * suffix convention the Lark/LINE/Slack credentials use. Tools that support a
 * per-agent override read this name first and fall back to the bare key
 * (`resolveExaApiKey` in tools/exa-search.ts is the worked example).
 *
 * MUST match `agentScopedRuntimeSecretKey` in the control plane
 * (src/lib/api/runtime-secret-keys.ts) — that is what writes the value, this
 * is what reads it.
 */
export function normalizeSecretKeySegment(value: string): string {
  // Edge underscores are stripped so every segment matches the key validators'
  // `[A-Z0-9]+(?:_[A-Z0-9]+)*` shape: a value with non-alphanumeric edges
  // (e.g. a Japanese credential label like `HISモバイル請求ポータル` → `HIS_`)
  // would otherwise build a key the PUT validator rejects. Agent slugs are
  // unaffected — AGENT_SLUG_PATTERN already forces alphanumeric edges.
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * The store key for ONE website sign-in this agent can use:
 * `BROWSER_CRED__<SLUG>__<LABEL>`.
 *
 * `__` is a safe separator because both segments are normalized with
 * `normalizeSecretKeySegment`, which collapses every run of non-alphanumerics
 * to a SINGLE underscore — so neither half can contain `__` and a split on it
 * always yields exactly three parts. That is what lets `browserCredentialLabel`
 * recover the label without knowing where the slug ends.
 */
export const BROWSER_CREDENTIAL_PREFIX = "BROWSER_CRED";
/**
 * The retired 2FA-seed lane (`BROWSER_TOTP__*`). Seeds are no longer saved or
 * read — a one-time code is relayed through the chat instead (it expires in
 * seconds, so unlike a password it is safe there, and the user keeps holding
 * the second factor). The key SHAPE is still accepted by the validator solely
 * so the control plane's delete-cleanup can null out rows saved before the
 * removal; nothing else references it.
 */
const LEGACY_BROWSER_TOTP_PREFIX = "BROWSER_TOTP";
/**
 * Non-secret metadata for the SAME label: a JSON blob `{username, site, sites}`.
 * A username is an identifier, not a secret — the keychain UI shows it the way
 * a password manager does, and the agent needs it in the clear to type it into
 * the email/username field (only the password takes the `browser_fill_secret`
 * path). It lives in this store anyway so a sign-in is ONE record with one
 * lifecycle: saved together, listed together, deleted together.
 */
export const BROWSER_META_PREFIX = "BROWSER_META";

/** The parsed `BROWSER_META__*` blob. Every part optional. */
export type BrowserCredentialMeta = {
  username: string | null;
  site: string | null;
  /**
   * The hosts the sign-in may be typed on (browser-signin-sites.ts), or null
   * for a sign-in saved before the list existed: then its saved `site`'s
   * host is the list (`allowedSignInSites`).
   */
  sites: string[] | null;
};

const SEGMENT = "[A-Z0-9]+(?:_[A-Z0-9]+)*";

/**
 * A sign-in's name with no A–Z or 0–9 at all — 「スズケン電子請求書」, as an
 * agent writing in Japanese names one — is keyed as `UTF8` + the base32 of its
 * UTF-8 bytes, so `browser_fill_secret` finds it by that same name. Only names
 * that normalize to nothing take this form, so every key saved before keeps
 * its label. Base32's alphabet (A–Z, 2–7) fits SEGMENT.
 *
 * MUST match `credentialLabelSegment` / `credentialLabelName` in the control
 * plane (src/lib/connections/browser-credential-key.ts): that writes the key,
 * this reads it.
 */
const ENCODED_LABEL_PREFIX = "UTF8";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

function base32Decode(text: string): Uint8Array | null {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = BASE32.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(bytes);
}

/**
 * The label segment of a sign-in's key: the name normalized as before
 * (`Acme login` → `ACME_LOGIN`) or, for a name with no A–Z or 0–9 but some
 * letter or number in another script, its encoded form. Empty for a name with
 * no letter or number at all. Idempotent: a segment passed back in yields
 * itself, so the agent may name a sign-in either way.
 */
export function credentialLabelSegment(label: string): string {
  const plain = normalizeSecretKeySegment(label);
  if (plain) return plain;
  const name = label.trim().replace(/\s+/g, " ");
  if (!/[\p{L}\p{N}]/u.test(name)) return "";
  return ENCODED_LABEL_PREFIX + base32Encode(new TextEncoder().encode(name));
}

/**
 * The name to show the agent for a label segment: the original name for an
 * encoded one, the segment itself otherwise. Encoded only when decoding and
 * keying again round-trips, so an older label that starts with `UTF8` reads
 * as itself.
 */
export function credentialLabelName(segment: string): string {
  if (!segment.startsWith(ENCODED_LABEL_PREFIX)) return segment;
  const bytes = base32Decode(segment.slice(ENCODED_LABEL_PREFIX.length));
  if (!bytes || bytes.length === 0) return segment;
  let name: string;
  try {
    name = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return segment;
  }
  return credentialLabelSegment(name) === segment ? name : segment;
}

function scopedKey(prefix: string, agentSlug: string, label: string): string {
  return `${prefix}__${normalizeSecretKeySegment(agentSlug)}__${credentialLabelSegment(label)}`;
}

function scopedLabel(prefix: string, key: string, agentSlug: string): string | null {
  if (!new RegExp(`^${prefix}__${SEGMENT}__${SEGMENT}$`).test(key)) return null;
  const scope = `${prefix}__${normalizeSecretKeySegment(agentSlug)}__`;
  if (!key.startsWith(scope)) return null;
  const label = key.slice(scope.length);
  return label.length > 0 ? credentialLabelName(label) : null;
}

export function browserCredentialKey(agentSlug: string, label: string): string {
  return scopedKey(BROWSER_CREDENTIAL_PREFIX, agentSlug, label);
}

export function browserMetaKey(agentSlug: string, label: string): string {
  return scopedKey(BROWSER_META_PREFIX, agentSlug, label);
}

export function isBrowserCredentialKey(key: string): boolean {
  return new RegExp(`^${BROWSER_CREDENTIAL_PREFIX}__${SEGMENT}__${SEGMENT}$`).test(key);
}

/** Legacy-cleanup only — see LEGACY_BROWSER_TOTP_PREFIX. */
export function isBrowserTotpKey(key: string): boolean {
  return new RegExp(`^${LEGACY_BROWSER_TOTP_PREFIX}__${SEGMENT}__${SEGMENT}$`).test(key);
}

export function isBrowserMetaKey(key: string): boolean {
  return new RegExp(`^${BROWSER_META_PREFIX}__${SEGMENT}__${SEGMENT}$`).test(key);
}

/** The label half of a credential key, when it belongs to `agentSlug`. */
export function browserCredentialLabel(key: string, agentSlug: string): string | null {
  return scopedLabel(BROWSER_CREDENTIAL_PREFIX, key, agentSlug);
}

export function browserMetaLabel(key: string, agentSlug: string): string | null {
  return scopedLabel(BROWSER_META_PREFIX, key, agentSlug);
}

export function agentScopedSecretKey(baseKey: string, agentSlug: string): string {
  return `${baseKey}__${normalizeSecretKeySegment(agentSlug)}`;
}

// Per-agent Exa key: `EXA_API_KEY__<SLUG>`. A research agent burns metered
// searches, so a workspace can give one agent its own key/quota instead of
// billing every agent's lookups to the shared workspace key. Accepted by shape
// in the `llm` namespace for the same reason as the Lark/LINE keys below — the
// slug half can't be a fixed allowlist entry.
const PER_AGENT_EXA_KEY_RE = /^EXA_API_KEY__[A-Z0-9_]+$/;

function isPerAgentExaKey(key: string): boolean {
  return PER_AGENT_EXA_KEY_RE.test(key);
}

/**
 * Workspace secret keys that a tool will also honor in per-agent form. Kept
 * deliberately small: a key listed here means some tool actually reads
 * `<KEY>__<SLUG>`, so the auth-warning check may treat a per-agent value as
 * satisfying the requirement. Listing a key no tool reads per-agent would
 * silence a warning for a tool that then fails at run time.
 */
const PER_AGENT_OVERRIDE_KEYS = new Set([
  "EXA_API_KEY",
  "SFDX_AUTH_URL",
  // The AWS specialist's IAM access key (`aws_pull_auth`, tools/aws-cli.ts).
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  // The Supabase / Vercel tokens (`supabase_pull_auth` / `vercel_pull_auth`,
  // tools/cli-token-auth.ts).
  "SUPABASE_ACCESS_TOKEN",
  "VERCEL_TOKEN",
  // The Cloudflare API token (`cloudflare_pull_auth`, the same bridge).
  "CLOUDFLARE_API_TOKEN",
]);

/**
 * Is `key` available to `agentSlug` — as its own per-agent value, or as the
 * workspace-wide one? The `hasSecret` view the auth-warning check passes, so a
 * warning reflects what the tool will actually resolve at run time.
 */
export function isSecretSetForAgent(key: string, agentSlug?: string | null): boolean {
  if (agentSlug && PER_AGENT_OVERRIDE_KEYS.has(key)) {
    const scoped = process.env[agentScopedSecretKey(key, agentSlug)]?.trim();
    if (scoped) return true;
  }
  if (!process.env[key]?.trim()) return false;
  // Set, but held back: an agent waiting on approval can't resolve it either.
  const shared = sharedKeyForEnvKey(key);
  return !shared || sharedKeyUsable(shared, agentSlug);
}

// Per-agent Lark credential keys: `LARK_APP_ID__<SLUG>` / `LARK_APP_SECRET__<SLUG>`,
// plus `LARK_DOMAIN__<SLUG>` ("feishu" | "lark") — the brand the scan-to-create
// flow minted the app on, needed so the adapter connects to the matching API
// domain. Each agent mints its own Lark app, so none of these can share one
// global slot.
const PER_AGENT_LARK_KEY_RE = /^LARK_(?:APP_ID|APP_SECRET|DOMAIN)__[A-Z0-9_]+$/;

function isPerAgentLarkKey(key: string): boolean {
  return PER_AGENT_LARK_KEY_RE.test(key);
}

// Per-agent LINE credential keys: `LINE_CHANNEL_SECRET__<SLUG>` /
// `LINE_CHANNEL_ACCESS_TOKEN__<SLUG>`. Every agent connects its own LINE
// Messaging API channel (Official Account), so none of these can share one
// global slot.
const PER_AGENT_LINE_KEY_RE = /^LINE_CHANNEL_(?:SECRET|ACCESS_TOKEN)__[A-Z0-9_]+$/;

function isPerAgentLineKey(key: string): boolean {
  return PER_AGENT_LINE_KEY_RE.test(key);
}

// Per-agent Photon (iMessage) keys: `PHOTON_PROJECT_ID__<SLUG>` /
// `PHOTON_PROJECT_SECRET__<SLUG>` (the pasted project pair),
// `PHOTON_WEBHOOK_SECRET__<SLUG>` (the webhook's signing secret, which
// verifies inbound webhooks on a PUBLIC path), `PHOTON_WEBHOOK_ID__<SLUG>`
// (so a re-connect/disconnect can retire it), and `PHOTON_LINE_TYPE__<SLUG>`
// / `PHOTON_PHONE_NUMBER__<SLUG>` (shared pool or the dedicated number).
// Every agent connects its own project, so none can share a slot. (The
// `LINQ_*` keys of the earlier Linq connector are no longer written.)
const PER_AGENT_IMESSAGE_KEY_RE =
  /^PHOTON_(?:PROJECT_ID|PROJECT_SECRET|WEBHOOK_SECRET|WEBHOOK_ID|LINE_TYPE|PHONE_NUMBER)__[A-Z0-9_]+$/;

function isPerAgentImessageKey(key: string): boolean {
  return PER_AGENT_IMESSAGE_KEY_RE.test(key);
}

// Per-agent Discord keys: `DISCORD_BOT_TOKEN__<SLUG>` (the pasted bot token)
// plus `DISCORD_APPLICATION_ID__<SLUG>` / `DISCORD_PUBLIC_KEY__<SLUG>`, both
// read from the token at connect time. Every agent is its own BYO bot.
const PER_AGENT_DISCORD_KEY_RE = /^DISCORD_(?:BOT_TOKEN|APPLICATION_ID|PUBLIC_KEY)__[A-Z0-9_]+$/;

// Per-agent AgentMail keys: `AGENTMAIL_API_KEY__<SLUG>` (pasted),
// `AGENTMAIL_INBOX_ID__<SLUG>` / `AGENTMAIL_INBOX_EMAIL__<SLUG>` (read at
// connect), `AGENTMAIL_WEBHOOK_SECRET__<SLUG>` (verifies inbound webhooks on a
// PUBLIC path) and `AGENTMAIL_WEBHOOK_ID__<SLUG>` (so a re-connect or
// disconnect can retire it).
const PER_AGENT_EMAIL_KEY_RE =
  /^AGENTMAIL_(?:API_KEY|INBOX_ID|INBOX_EMAIL|WEBHOOK_SECRET|WEBHOOK_ID)__[A-Z0-9_]+$/;

function isPerAgentEmailKey(key: string): boolean {
  return PER_AGENT_EMAIL_KEY_RE.test(key);
}

function isPerAgentDiscordKey(key: string): boolean {
  return PER_AGENT_DISCORD_KEY_RE.test(key);
}

// Per-agent WeChat (ClawBot) account keys: `WECHAT_BOT_TOKEN__<SLUG>` (the
// iLink bot token from the QR login), `WECHAT_BOT_ID__<SLUG>`,
// `WECHAT_OWNER_ID__<SLUG>` (the scanner's WeChat user id — the only sender
// the adapter answers) and `WECHAT_BASE_URL__<SLUG>` (the iLink host the
// login assigned). One personal WeChat per agent.
const PER_AGENT_WECHAT_KEY_RE = /^WECHAT_(?:BOT_TOKEN|BOT_ID|OWNER_ID|BASE_URL)__[A-Z0-9_]+$/;

function isPerAgentWechatKey(key: string): boolean {
  return PER_AGENT_WECHAT_KEY_RE.test(key);
}

// Per-agent Microsoft Teams bot credentials: `TEAMS_APP_ID__<SLUG>` (Entra
// app / client id — also the Azure Bot id), `TEAMS_APP_PASSWORD__<SLUG>`
// (client secret), `TEAMS_APP_TENANT_ID__<SLUG>` (the customer's Entra tenant,
// required for single-tenant apps) and `TEAMS_APP_TYPE__<SLUG>`
// ("SingleTenant" | "MultiTenant"). BYO bot: every agent gets its own Entra
// app + Azure Bot registration, so none of these can share a global slot.
const PER_AGENT_TEAMS_KEY_RE = /^TEAMS_APP_(?:ID|PASSWORD|TENANT_ID|TYPE)__[A-Z0-9_]+$/;

function isPerAgentTeamsKey(key: string): boolean {
  return PER_AGENT_TEAMS_KEY_RE.test(key);
}

// Per-agent Twilio voice credentials: `TWILIO_AUTH_TOKEN__<SLUG>` /
// `TWILIO_ACCOUNT_SID__<SLUG>` / `TWILIO_PHONE_NUMBER__<SLUG>`. Every agent
// answers its own number, so none of these can share a global slot. The auth
// token must reach process.env: it is what verifies the inbound-call HMAC on a
// public webhook path (voice/twilio-signature.ts), and that check runs per call.
// TWILIO_VOICE_WEBHOOK_URL is not a credential: it is the absolute URL the
// control plane pointed this agent's number at. Outbound calls need it to
// tell Twilio where to fetch TwiML, and there is no inbound request to read
// a forwarded host from when the agent is the caller.
// VOICE_REALTIME_VOICE / VOICE_REALTIME_MODEL are not credentials either:
// they are the agent's chosen realtime voice and model (voice/register.ts),
// here for the same reason as the webhook URL — the store's per-agent scoping
// and env mirror are what the call path reads. VOICE_TRANSFER_TARGETS (the
// owner's list of numbers a call may be transferred to) likewise.
const PER_AGENT_VOICE_KEY_RE =
  /^(?:TWILIO_(?:AUTH_TOKEN|ACCOUNT_SID|PHONE_NUMBER|VOICE_WEBHOOK_URL)|VOICE_REALTIME_(?:VOICE|MODEL)|VOICE_TRANSFER_TARGETS)__[A-Z0-9_]+$/;

function isPerAgentVoiceKey(key: string): boolean {
  return PER_AGENT_VOICE_KEY_RE.test(key);
}

// Per-agent Slack credential keys: the App-Configuration pair the operator
// pastes for this agent (`SLACK_APP_CONFIG_TOKEN/APP_CONFIG_REFRESH_TOKEN`,
// slack-config.ts), the minted app's identity + credentials
// (`SLACK_APP_ID__<SLUG>`, `SLACK_CLIENT_ID/CLIENT_SECRET/SIGNING_SECRET`) and
// the install result (`SLACK_BOT_TOKEN/BOT_USER_ID/TEAM_ID/TEAM_NAME`), both
// written by the register flow (slack-register.ts). Every agent mints its own
// Slack app from its own chain, so none of these can share one global slot.
//
// `SLACK_ACCESS_*` is the agent's second, separate Slack app: the one that
// signs it in to the person's OWN Slack (slack-access.ts — the `slack`
// connection lane), as opposed to the channel bot people message. Its user
// token reads and posts as that person, so none of it is env-mirrored (see
// ENV_MIRRORED_SLACK_KEY_RE): the slack_* tools read it straight from the
// store, the way browser_fill_secret reads a password.
const PER_AGENT_SLACK_KEY_RE =
  /^SLACK_(?:APP_CONFIG_TOKEN|APP_CONFIG_REFRESH_TOKEN|APP_ID|APP_TOKEN|CLIENT_ID|CLIENT_SECRET|SIGNING_SECRET|BOT_TOKEN|BOT_USER_ID|TEAM_ID|TEAM_NAME|ACCESS_APP_ID|ACCESS_CLIENT_ID|ACCESS_CLIENT_SECRET|ACCESS_USER_TOKEN|ACCESS_USER_ID|ACCESS_USER_NAME|ACCESS_TEAM_ID|ACCESS_TEAM_NAME|ACCESS_TEAM_URL|ACCESS_SCOPES|ACCESS_CONNECTED_BY)__[A-Z0-9_]+$/;

function isPerAgentSlackKey(key: string): boolean {
  return PER_AGENT_SLACK_KEY_RE.test(key);
}

// The env-mirrored subset of the per-agent Slack keys: what the channels
// resolver / adapter reads live (bot token, signing secret, bot user id) plus
// the durable identity the status route reports (app/team). The OAuth client
// pair and the App-Configuration pair stay store-only — they are only ever read
// server-side by the register flow, and neither the client secret nor a chain
// that can delete Slack apps has any business in an env tool calls can read.
const ENV_MIRRORED_SLACK_KEY_RE =
  /^SLACK_(?:APP_ID|APP_TOKEN|SIGNING_SECRET|BOT_TOKEN|BOT_USER_ID|TEAM_ID|TEAM_NAME)__[A-Z0-9_]+$/;

export function runtimeSecretsPath(root: string): string {
  return join(root, "config", "runtime-secrets.enc.json");
}

/**
 * A copy of the Keychain as it was last saved, beside it. The file is the only
 * place the keys live, so one bad write to it (a full disk, a power cut, or
 * anything that ever writes over it by mistake) used to lose every key and stop
 * the computer at its next start. Now the copy is opened instead and the file
 * is put back from it.
 */
export function runtimeSecretsBackupPath(root: string): string {
  return `${runtimeSecretsPath(root)}.bak`;
}

/** Open a Keychain file's text with the current gateway secret, or the previous one after a rotation. */
function openSecretsFile(
  raw: string,
  env: RuntimeEnv,
): { payload: SecretPayload; underPreviousSecret: boolean } {
  const encrypted = JSON.parse(raw) as EncryptedFile;
  try {
    return { payload: decryptPayload(encrypted, env.gatewaySecret, env.tenantId), underPreviousSecret: false };
  } catch (error) {
    // The gateway secret was rotated (scripts/rotate-runtime-secrets.mts): the
    // file is still under the previous one. Open it with that once; the caller
    // saves it under the current secret right away, so the previous one can
    // leave the environment on the next restart. Without this the rotation
    // would lock the tenant out of its Keychain — the key derives from the secret.
    const previous = env.gatewaySecretPrevious;
    if (!previous) throw error;
    try {
      return { payload: decryptPayload(encrypted, previous, env.tenantId), underPreviousSecret: true };
    } catch {
      throw error;
    }
  }
}

export async function loadRuntimeSecretStore(env: RuntimeEnv): Promise<RuntimeSecretStore> {
  const path = runtimeSecretsPath(env.root);
  const empty = (): RuntimeSecretStore => ({ path, payload: { version: 1, records: {} } });
  /** The file's text, or null when there is no file. */
  let raw: string | null;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    raw = null;
  }
  let opened: ReturnType<typeof openSecretsFile> | null = null;
  /** Why a file that is there could not be opened. */
  let failure: unknown;
  if (raw !== null) {
    try {
      opened = openSecretsFile(raw, env);
    } catch (error) {
      failure = error;
    }
  }
  if (opened) {
    const store = { path, payload: opened.payload };
    if (opened.underPreviousSecret) {
      await saveRuntimeSecretStore(store, env);
      console.log("[secrets] Keychain re-encrypted under the rotated gateway secret");
    } else {
      await refreshBackupOnce(path);
    }
    return store;
  }

  // The file is missing, or it is there and cannot be opened. Use the copy
  // kept at the last save. A missing file counts too: starting with no keys
  // beside a good copy would write over that copy at the first save, and a
  // start saves (the shared-key rules).
  const backupPath = runtimeSecretsBackupPath(env.root);
  let backup: string | null;
  try {
    backup = await readFile(backupPath, "utf8");
  } catch (error) {
    // A copy that is there and cannot be read is still the only good one.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw failure ?? error;
    backup = null;
  }
  // An empty copy holds nothing that could be read back: the same as no copy.
  if (backup !== null && backup.trim() === "") backup = null;
  if (backup === null) {
    // No file and no copy: a new computer.
    if (raw === null) return empty();
    // An empty file holds nothing either, so with no copy it counts as no
    // file (a write cut short left one on the Mac app's first disks).
    // Anything else stops the start, as before: the file may still be
    // recoverable.
    if (raw.trim() === "") {
      console.error("[secrets] the Keychain file is empty and there is no copy to restore; starting with no keys");
      return empty();
    }
    throw failure;
  }

  // A copy that does not open stops the start too, beside an empty file or
  // none: starting with no keys would write over the copy at the next save,
  // and the copy may open again (a wrong gateway secret, or one rotated
  // without the previous one at hand).
  let restored: ReturnType<typeof openSecretsFile>;
  try {
    restored = openSecretsFile(backup, env);
  } catch (error) {
    throw (
      failure ??
      new Error(
        "The Keychain file is missing and the copy kept at the last save cannot be opened, so the agent computer did not start with no keys.",
        { cause: error },
      )
    );
  }
  const store = { path, payload: restored.payload };
  const found =
    raw === null
      ? "the Keychain file was missing"
      : `the Keychain file could not be opened (${failure instanceof Error ? failure.message : String(failure)})`;
  try {
    await saveRuntimeSecretStore(store, env);
    console.error(`[secrets] ${found}; it was put back from the copy kept at the last save`);
  } catch (error) {
    // The keys are in hand, so the computer starts with them. The copy on disk
    // is untouched and the next start, or the next save, tries again.
    console.error(
      `[secrets] ${found}; its keys were read from the copy kept at the last save, and the file could not be put back: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  return store;
}

/**
 * Writes to one Keychain file run one at a time, in the order they were asked
 * for. Two saves that overlapped used to share a temp file (one of them failed)
 * and could leave the copy older than the file.
 */
const writeQueues = new Map<string, Promise<void>>();

function inWriteOrder(path: string, write: () => Promise<void>): Promise<void> {
  const run = (writeQueues.get(path) ?? Promise.resolve()).then(write, write);
  // The stored promise never rejects, so one failed write does not fail the next.
  const settled = run.catch(() => undefined).then(() => {
    if (writeQueues.get(path) === settled) writeQueues.delete(path);
  });
  writeQueues.set(path, settled);
  return run;
}

export async function saveRuntimeSecretStore(
  store: RuntimeSecretStore,
  env: RuntimeEnv,
): Promise<void> {
  await inWriteOrder(store.path, async () => {
    await mkdir(dirname(store.path), { recursive: true });
    // Encrypted here, at this save's turn, so the last save to run writes the
    // store as it is now.
    const text = `${JSON.stringify(encryptPayload(store.payload, env), null, 2)}\n`;
    await replaceFile(store.path, text);
    // Then the copy (`runtimeSecretsBackupPath`). The save itself has
    // succeeded, so a failure here is logged, not thrown.
    await replaceFile(`${store.path}.bak`, text).catch((error) => {
      console.warn(
        `[secrets] could not write the Keychain's copy: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    backupChecked.add(store.path);
  });
}

/**
 * A Keychain saved before copies were kept has none until its next save, and
 * a copy can be older than the file (a save whose copy failed). So the first
 * time a file opens in this process, its copy is made to match it. Best
 * effort, and in the same queue as the saves, so it cannot put an older copy
 * over a newer one.
 */
const backupChecked = new Set<string>();

async function refreshBackupOnce(path: string): Promise<void> {
  if (backupChecked.has(path)) return;
  backupChecked.add(path);
  await inWriteOrder(path, async () => {
    const [file, copy] = await Promise.all([
      readFile(path, "utf8"),
      readFile(`${path}.bak`, "utf8").catch(() => null),
    ]);
    if (file !== copy) await replaceFile(`${path}.bak`, file);
  }).catch((error) => {
    backupChecked.delete(path);
    console.warn(
      `[secrets] could not write the Keychain's copy: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
}

/**
 * Write beside the file, flush, and rename over it: a crash or a power cut
 * mid-write must not leave a torn or empty file, which no secret can open
 * again.
 */
async function replaceFile(path: string, text: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const handle = await open(tmp, "wx");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function applyRuntimeSecretsToEnv(store: RuntimeSecretStore): void {
  for (const [namespace, records] of Object.entries(store.payload.records)) {
    if (!records) continue;
    for (const [key, record] of Object.entries(records)) {
      if (shouldApplyToEnv(namespace as RuntimeSecretNamespace, key, record.value)) {
        process.env[key] = record.value;
      }
    }
  }
}

/**
 * The store the server keeps in memory for a Keychain file. A change made
 * through a second instance loaded from the same file was saved, and then
 * dropped by the server's next save, which wrote its own older view (a phone
 * number's keys were lost this way). `patchRuntimeSecrets` now always changes
 * the held instance.
 */
const heldStores = new Map<string, RuntimeSecretStore>();

export function holdRuntimeSecretStore(store: RuntimeSecretStore): void {
  heldStores.set(store.path, store);
}

export async function patchRuntimeSecrets(input: {
  env: RuntimeEnv;
  store: RuntimeSecretStore;
  namespace: RuntimeSecretNamespace;
  patch: Record<string, string | null>;
  source?: string;
}): Promise<RuntimeSecretStatus[]> {
  const store = heldStores.get(input.store.path) ?? input.store;
  const namespaceRecords = {
    ...(store.payload.records[input.namespace] ?? {}),
  };
  const updatedAt = new Date().toISOString();

  for (const [rawKey, value] of Object.entries(input.patch)) {
    const key = rawKey.trim().toUpperCase();
    const validation = validateRuntimeSecretKey(input.namespace, key, value);
    if (validation) throw new Error(validation);

    if (value === null) {
      delete namespaceRecords[key];
      // A reserved name was never mirrored, so the variable of that name is
      // the server's own: removing the stored key must not unset `PATH`.
      if (!isReservedEnvKey(key)) delete process.env[key];
    } else {
      namespaceRecords[key] = {
        value,
        updatedAt,
        source: input.source,
      };
      if (shouldApplyToEnv(input.namespace, key, value)) {
        process.env[key] = value;
      }
    }
  }

  store.payload.records[input.namespace] = namespaceRecords;
  // The caller's own instance shows the change too.
  input.store.payload.records[input.namespace] = namespaceRecords;
  await saveRuntimeSecretStore(store, input.env);
  return listRuntimeSecretStatuses(store, input.namespace);
}

export function readRuntimeSecretValues(
  store: RuntimeSecretStore,
  namespace: RuntimeSecretNamespace,
): Record<string, string> {
  const records = store.payload.records[namespace] ?? {};
  const out: Record<string, string> = {};
  for (const [key, record] of Object.entries(records)) {
    out[key] = record.value;
  }
  return out;
}

export function listRuntimeSecretStatuses(
  store: RuntimeSecretStore,
  namespace?: RuntimeSecretNamespace,
): RuntimeSecretStatus[] {
  const namespaces = namespace
    ? [namespace]
    : (Object.keys(ALLOWED_KEYS) as RuntimeSecretNamespace[]).filter((ns) => ns !== "access");
  return namespaces.flatMap((ns) => {
    const records = store.payload.records[ns] ?? {};
    return Object.entries(records)
      .map(([key, record]) => ({
        namespace: ns,
        key,
        masked: ns === "browser" && !isBrowserMetaKey(key) ? BROWSER_PASSWORD_MASK : maskSecret(record.value),
        length: record.value.length,
        updatedAt: record.updatedAt,
        source: record.source,
        // Browser meta rows (username/site) are identifiers, not secrets: the
        // keychain UI needs them in the clear, and masking an email address
        // would make the list unreadable without protecting anything.
        ...(ns === "browser" && isBrowserMetaKey(key) ? { value: record.value } : {}),
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  });
}

export function normalizeRuntimeSecretNamespace(
  value: unknown,
): RuntimeSecretNamespace | null {
  if (
    value === "llm" ||
    value === "catalog" ||
    value === "lark" ||
    value === "line" ||
    value === "imessage" ||
    value === "discord" ||
    value === "wechat" ||
    value === "email" ||
    value === "slack" ||
    value === "teams" ||
    value === "browser"
  ) {
    return value;
  }
  return null;
}

export function validateRuntimeSecretPatch(
  namespace: RuntimeSecretNamespace,
  patch: unknown,
): Record<string, string | null> | string {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return "patch must be an object";
  }

  const sanitized: Record<string, string | null> = {};
  for (const [rawKey, value] of Object.entries(patch as Record<string, unknown>)) {
    const key = rawKey.trim().toUpperCase();
    const validation = validateRuntimeSecretKey(
      namespace,
      key,
      value === null || typeof value === "string" ? value : undefined,
    );
    if (validation) return validation;
    if (value === null) {
      sanitized[key] = null;
    } else if (typeof value === "string") {
      sanitized[key] = value;
    } else {
      return `value for ${key} must be string or null`;
    }
  }
  return sanitized;
}

export function statusByNamespace(statuses: RuntimeSecretStatus[]): Record<
  RuntimeSecretNamespace,
  { secrets: RuntimeSecretStatus[] }
> {
  return {
    llm: { secrets: statuses.filter((status) => status.namespace === "llm") },
    catalog: { secrets: statuses.filter((status) => status.namespace === "catalog") },
    lark: { secrets: statuses.filter((status) => status.namespace === "lark") },
    line: { secrets: statuses.filter((status) => status.namespace === "line") },
    imessage: { secrets: statuses.filter((status) => status.namespace === "imessage") },
    discord: { secrets: statuses.filter((status) => status.namespace === "discord") },
    wechat: { secrets: statuses.filter((status) => status.namespace === "wechat") },
    email: { secrets: statuses.filter((status) => status.namespace === "email") },
    voice: { secrets: statuses.filter((status) => status.namespace === "voice") },
    slack: { secrets: statuses.filter((status) => status.namespace === "slack") },
    teams: { secrets: statuses.filter((status) => status.namespace === "teams") },
    browser: { secrets: statuses.filter((status) => status.namespace === "browser") },
    access: { secrets: [] },
  };
}

/**
 * The credential labels THIS agent can fill, newest-write first. Password and
 * seed values never leave the store — this reads statuses, not
 * `readRuntimeSecretValues`. The username IS included (from the meta blob):
 * it's an identifier the agent types into the email/username field itself
 * with `browser_type`; only the password takes the fill-secret path.
 */
export function listBrowserCredentialLabels(
  store: RuntimeSecretStore,
  agentSlug: string,
): { label: string; updatedAt: string; username: string | null }[] {
  const statuses = listRuntimeSecretStatuses(store, "browser");
  return statuses
    .map((status) => ({
      label: browserCredentialLabel(status.key, agentSlug),
      updatedAt: status.updatedAt,
    }))
    .filter((row): row is { label: string; updatedAt: string } => row.label !== null)
    .map((row) => ({
      ...row,
      username: readBrowserCredentialMeta(store, agentSlug, row.label).username,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Every saved website password on this agent computer, every agent's. Used
 * only to SCRUB browser tool output (tools/browser-redact.ts): a value found
 * there is replaced, so it never reaches the model. Nothing returns these.
 */
export function allBrowserCredentialValues(store: RuntimeSecretStore): string[] {
  const values = readRuntimeSecretValues(store, "browser");
  return Object.entries(values)
    .filter(([key, value]) => isBrowserCredentialKey(key) && typeof value === "string" && value)
    .map(([, value]) => value);
}

/** The stored value for one label, or null. The only reader that types a password. */
export function readBrowserCredential(
  store: RuntimeSecretStore,
  agentSlug: string,
  label: string,
): string | null {
  const values = readRuntimeSecretValues(store, "browser");
  return values[browserCredentialKey(agentSlug, label)] ?? null;
}

/**
 * The non-secret metadata saved beside one sign-in (`BROWSER_META__*`).
 * Tolerant of absence and of malformed JSON — meta is decoration on the
 * credential, and a bad blob must never make the password unusable.
 */
export function readBrowserCredentialMeta(
  store: RuntimeSecretStore,
  agentSlug: string,
  label: string,
): BrowserCredentialMeta {
  const values = readRuntimeSecretValues(store, "browser");
  return parseBrowserCredentialMeta(values[browserMetaKey(agentSlug, label)]);
}

/** Parse one `BROWSER_META__*` JSON blob. Exported for the status consumers. */
export function parseBrowserCredentialMeta(raw: string | undefined | null): BrowserCredentialMeta {
  if (!raw) return { username: null, site: null, sites: null };
  try {
    const parsed = JSON.parse(raw) as { username?: unknown; site?: unknown; sites?: unknown };
    return {
      username:
        typeof parsed.username === "string" && parsed.username.trim() ? parsed.username : null,
      site: typeof parsed.site === "string" && parsed.site.trim() ? parsed.site : null,
      sites: Array.isArray(parsed.sites) ? normalizeSignInSites(parsed.sites) : null,
    };
  } catch {
    // Unreadable: no username, no site and an EMPTY list, so the fill asks
    // rather than typing anywhere.
    return { username: null, site: null, sites: [] };
  }
}

function validateRuntimeSecretKey(
  namespace: RuntimeSecretNamespace,
  key: string,
  /** The value being saved; `null` when the key is being removed. */
  value?: string | null,
): string | null {
  if (!ENV_KEY_RE.test(key)) return `invalid secret key: ${JSON.stringify(key)}`;
  if (isReservedEnvKey(key)) {
    // One saved before the rule can still be removed: that only takes it out
    // of the store (patchRuntimeSecrets leaves the environment alone).
    if (value === null) return null;
    return `${key} is a name this agent computer uses for its own settings and can't be saved as a key. Choose another name.`;
  }
  if (typeof value === "string" && !savedSettingAllows(key, value)) {
    return `${key} can only be ${SAVED_SETTING_VALUES[key]!.join(" or ")}.`;
  }
  // Per-agent Exa/Lark/LINE/Slack creds are dynamically named, so they can't be
  // a fixed allowlist entry — accept them by shape within their namespace.
  if (namespace === "llm" && isPerAgentExaKey(key)) return null;
  if (namespace === "lark" && isPerAgentLarkKey(key)) return null;
  if (namespace === "line" && isPerAgentLineKey(key)) return null;
  if (namespace === "imessage" && isPerAgentImessageKey(key)) return null;
  if (namespace === "discord" && isPerAgentDiscordKey(key)) return null;
  if (namespace === "wechat" && isPerAgentWechatKey(key)) return null;
  if (namespace === "email" && isPerAgentEmailKey(key)) return null;
  if (namespace === "voice" && isPerAgentVoiceKey(key)) return null;
  if (namespace === "slack" && isPerAgentSlackKey(key)) return null;
  if (namespace === "teams" && isPerAgentTeamsKey(key)) return null;
  if (
    namespace === "browser" &&
    (isBrowserCredentialKey(key) || isBrowserTotpKey(key) || isBrowserMetaKey(key))
  ) {
    return null;
  }
  const allowed = ALLOWED_KEYS[namespace];
  if (allowed && !allowed.includes(key)) {
    return `${key} is not allowed in namespace ${namespace}`;
  }
  return null;
}

// Which keys get mirrored into `process.env`. Everything whose consumer reads
// the environment (LLM SDKs, the Lark/LINE adapters, catalog installs) is
// listed. `slack` mirrors only the per-agent adapter subset — the App-Config
// pair and the OAuth client pair deliberately stay store-only (see the
// ALLOWED_KEYS comment).
function shouldApplyToEnv(namespace: RuntimeSecretNamespace, key: string, value: string): boolean {
  if (!ENV_KEY_RE.test(key)) return false;
  // A key saved before reserved names were refused stays in the store, where
  // it can be seen and removed, and never reaches the server's environment.
  if (isReservedEnvKey(key)) return false;
  if (!savedSettingAllows(key, value)) return false;
  // Never: a website password in process.env would be one `env` away from any
  // tool that can read the environment, which is exactly what this lane exists
  // to prevent.
  if (namespace === "browser") return false;
  if (namespace === "slack") return ENV_MIRRORED_SLACK_KEY_RE.test(key);
  return (
    namespace === "llm" ||
    namespace === "catalog" ||
    namespace === "lark" ||
    namespace === "line" ||
    // The adapter reads the Photon project pair from the environment when it
    // first talks to Photon, and the signing secret verifies inbound webhooks.
    namespace === "imessage" ||
    // The resolver builds the Discord adapter from the environment on every
    // rebuild, and the token is read live per Gateway login.
    namespace === "discord" ||
    // The WeChat adapter reads its token / owner / host live per poll.
    namespace === "wechat" ||
    // The email adapter is built from the environment on rebuild, and its
    // signing secret verifies webhooks on a public path.
    namespace === "email" ||
    // All four Teams keys are adapter-construction inputs the channels
    // resolver reads from the environment on rebuild — there is no store-only
    // subset like Slack's App-Config chain.
    namespace === "teams" ||
    // The Twilio auth token verifies the inbound-call HMAC on a PUBLIC path,
    // per call, before any agent is resolved — so it has to be readable from
    // the environment the way the Lark/LINE adapter creds are.
    namespace === "voice"
  );
}

/**
 * What a saved website password shows in a status listing: never any of its
 * characters. A key's first and last 4 tell two long keys apart; a password is
 * short enough that they would give most of it away.
 */
export const BROWSER_PASSWORD_MASK = "••••••••";

/** Show only the first 4 + last 4 chars; everything in between gets dots. */
function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 8) return "*".repeat(value.length);
  return `${value.slice(0, 4)}${"*".repeat(Math.max(4, value.length - 8))}${value.slice(-4)}`;
}

function encryptPayload(payload: SecretPayload, env: RuntimeEnv): EncryptedFile {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(env.gatewaySecret, env.tenantId, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptPayload(
  encrypted: EncryptedFile,
  gatewaySecret: string,
  tenantId: string,
): SecretPayload {
  if (
    encrypted.version !== 1 ||
    encrypted.algorithm !== "aes-256-gcm" ||
    encrypted.kdf !== "scrypt"
  ) {
    throw new Error("unsupported runtime secrets file format");
  }
  const salt = Buffer.from(encrypted.salt, "base64");
  const iv = Buffer.from(encrypted.iv, "base64");
  const tag = Buffer.from(encrypted.tag, "base64");
  const ciphertext = Buffer.from(encrypted.ciphertext, "base64");
  const key = deriveKey(gatewaySecret, tenantId, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed = JSON.parse(plaintext.toString("utf8")) as SecretPayload;
  if (parsed.version !== 1 || !parsed.records || typeof parsed.records !== "object") {
    throw new Error("invalid runtime secrets payload");
  }
  return parsed;
}

function deriveKey(gatewaySecret: string, tenantId: string, salt: Buffer): Buffer {
  return scryptSync(`${gatewaySecret}:${tenantId}`, salt, 32);
}
