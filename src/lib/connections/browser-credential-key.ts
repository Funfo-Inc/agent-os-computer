/**
 * Store-key shape for a saved website sign-in: `BROWSER_CRED__<SLUG>__<LABEL>`.
 *
 * Split out of `browser-credentials.ts` (which is `server-only`) so the shape
 * can be unit-tested directly — the same split `exa-key-parse.ts` makes for the
 * same reason. Pure string work, no I/O.
 *
 * MUST stay in step with the runtime half (`browserCredentialKey` /
 * `browserCredentialLabel` in apps/mastra-runtime/src/secrets.ts): this writes
 * the key, that reads it, and nothing links them at compile time.
 */

const PREFIX = "BROWSER_CRED";
/**
 * The retired 2FA-seed lane. Seeds are no longer saved (a one-time code is
 * relayed through the chat instead); the key shape survives only so
 * `deleteBrowserCredential` can null out rows saved before the removal.
 */
const LEGACY_TOTP_PREFIX = "BROWSER_TOTP";
/**
 * Non-secret metadata for the SAME label: a JSON blob `{username, site}`.
 * Usernames/sites are identifiers a password manager displays, not secrets —
 * the runtime's status listing returns this key's value in the clear.
 */
const META_PREFIX = "BROWSER_META";

/**
 * MUST match `normalizeSecretKeySegment` in the runtime. Collapsing every run
 * of non-alphanumerics to ONE underscore is what keeps `__` unambiguous as the
 * separator — neither segment can then contain one. Edge underscores are
 * stripped because the runtime's key validator requires each segment to start
 * and end alphanumeric — without this, a label with non-ASCII edges (e.g.
 * `HISモバイル請求ポータル` → `HIS_`) builds a key the runtime rejects with 400.
 * A label that is ENTIRELY non-alphanumeric normalizes to the empty string;
 * callers must treat that as "no usable name" (see `saveBrowserCredential`).
 */
export function normalizeCredentialSegment(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * A sign-in's name with no A–Z or 0–9 at all — 「スズケン電子請求書」, as an
 * agent writing in Japanese names one — is keyed as `UTF8` + the base32 of its
 * UTF-8 bytes, so it can be saved and read back by that same name. Only names
 * that normalize to nothing take this form, so every key saved before keeps
 * its label. Base32's alphabet (A–Z, 2–7) fits the key segment shape.
 *
 * MUST match `credentialLabelSegment` / `credentialLabelName` in the runtime
 * (apps/mastra-runtime/src/secrets.ts).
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

/** A name as it is keyed when encoded: trimmed, inner whitespace as one space. */
function tidyLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ");
}

/**
 * The label segment of a sign-in's key: the name normalized as before
 * (`Acme login` → `ACME_LOGIN`) or, for a name with no A–Z or 0–9 but some
 * letter or number in another script, its encoded form. Empty for a name with
 * no letter or number at all ("---"). Idempotent: a segment passed back in
 * (from a listing) yields itself.
 */
export function credentialLabelSegment(label: string): string {
  const plain = normalizeCredentialSegment(label);
  if (plain) return plain;
  const name = tidyLabel(label);
  if (!/[\p{L}\p{N}]/u.test(name)) return "";
  return ENCODED_LABEL_PREFIX + base32Encode(new TextEncoder().encode(name));
}

/**
 * The name to show (and to give the agent) for a label segment: the original
 * name for an encoded one, the segment itself otherwise. A segment counts as
 * encoded only when decoding it and keying the result again gives the same
 * segment, so a name saved before that happens to start with `UTF8` reads as
 * itself.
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
  return `${prefix}__${normalizeCredentialSegment(agentSlug)}__${credentialLabelSegment(label)}`;
}

function scopedLabel(prefix: string, key: string, agentSlug: string): string | null {
  // The trailing `__` matters: without it a slug that is a prefix of another
  // (`agent` vs `agent-two`) would claim the other's credentials.
  const scope = `${prefix}__${normalizeCredentialSegment(agentSlug)}__`;
  if (!key.startsWith(scope)) return null;
  const label = key.slice(scope.length);
  return label.length > 0 ? credentialLabelName(label) : null;
}

export function browserCredentialKey(agentSlug: string, label: string): string {
  return scopedKey(PREFIX, agentSlug, label);
}

/** Legacy-cleanup only — see LEGACY_TOTP_PREFIX. */
export function browserTotpKey(agentSlug: string, label: string): string {
  return scopedKey(LEGACY_TOTP_PREFIX, agentSlug, label);
}

export function browserMetaKey(agentSlug: string, label: string): string {
  return scopedKey(META_PREFIX, agentSlug, label);
}

/** The label half of a password key belonging to `agentSlug`, or null. */
export function credentialLabelFor(key: string, agentSlug: string): string | null {
  return scopedLabel(PREFIX, key, agentSlug);
}

/** The label half of a metadata key belonging to `agentSlug`, or null. */
export function metaLabelFor(key: string, agentSlug: string): string | null {
  return scopedLabel(META_PREFIX, key, agentSlug);
}

/**
 * Every browser-namespace key `agentSlug` holds — password, metadata and any
 * legacy 2FA seed, across all its labels — picked from a store listing. What
 * `purgeAgentBrowserCredentials` nulls when the agent is deleted or changes
 * hands. Matches the whole slug segment, so `agent` never claims `agent-two`.
 */
export function agentBrowserSecretKeys(keys: readonly string[], agentSlug: string): string[] {
  const segment = normalizeCredentialSegment(agentSlug);
  if (!segment) return [];
  const scopes = [PREFIX, META_PREFIX, LEGACY_TOTP_PREFIX].map(
    (prefix) => `${prefix}__${segment}__`,
  );
  return keys.filter((key) =>
    scopes.some((scope) => key.startsWith(scope) && key.length > scope.length),
  );
}

export type ParsedBrowserSecretKey = {
  kind: "credential" | "meta";
  /**
   * The normalized slug segment (`BROWSER_BOT`), NOT the original agent slug
   * (`browser-bot`) — normalization is lossy, so the keychain matches it
   * against `normalizeCredentialSegment(agent.slug)` over the tenant's agents.
   */
  slugSegment: string;
  label: string;
};

/**
 * Parse ANY browser-namespace key without knowing the agent — how the
 * workspace keychain aggregates every agent's sign-ins from one store listing.
 * Both segments are normalized (no `__` inside either), so a split on `__`
 * yields exactly [prefix, slug, label] for well-formed keys.
 */
export function parseBrowserSecretKey(key: string): ParsedBrowserSecretKey | null {
  const parts = key.split("__");
  if (parts.length !== 3) return null;
  const [prefix, slugSegment, label] = parts;
  if (!slugSegment || !label) return null;
  // A legacy `BROWSER_TOTP__*` row parses to null on purpose: nothing reads a
  // seed anymore, so the keychain must not surface one.
  const kind =
    prefix === PREFIX
      ? ("credential" as const)
      : prefix === META_PREFIX
        ? ("meta" as const)
        : null;
  if (!kind) return null;
  return { kind, slugSegment, label: credentialLabelName(label) };
}
