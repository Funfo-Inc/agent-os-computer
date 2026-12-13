import { createHmac, randomBytes } from "node:crypto";

/**
 * Pure helpers for the `x` connection lane — pasted-key parsing and the OAuth
 * 1.0a signer the connect-time check uses. Split out of `x-auth.ts` (which is
 * `server-only`) so they are unit-testable.
 *
 * The signer mirrors `oauth1Header` in apps/mastra-runtime/src/tools/x-api.ts
 * (a separate package); both are pinned to X's published signature example.
 */

export type XKeys = {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessTokenSecret: string;
};

export type XKeysParse = { ok: true; keys: XKeys } | { ok: false; error: string };

// X's console calls the first pair "Consumer Key/Secret" under OAuth 1.0 keys
// (older docs: "API Key/Secret"), so errors name both.
const FIELD_LABELS: Record<keyof XKeys, string> = {
  apiKey: "Consumer Key (API Key)",
  apiSecret: "Consumer Secret (API Key Secret)",
  accessToken: "Access Token",
  accessTokenSecret: "Access Token Secret",
};

/** Tolerate how keys arrive from a terminal or an env file: quotes, a `NAME=` prefix. */
function clean(raw: unknown): string {
  let value = typeof raw === "string" ? raw.trim() : "";
  value = value.replace(/^(?:export\s+)?[A-Z][A-Z0-9_]*\s*[=:]\s*/, "").trim();
  value = value.replace(/^["'`]|["'`]$/g, "").trim();
  return value;
}

/**
 * Accept the four pasted keys, or say which one is wrong. The shape checks stay
 * permissive (X's formats are X's to change; a check that outlives its accuracy
 * locks people out), except where a common mix-up is recognizable: the app's
 * Bearer Token or an OAuth 2.0 Client ID pasted where the Access Token goes.
 */
export function parseXKeys(input: Partial<Record<keyof XKeys, unknown>>): XKeysParse {
  const keys: XKeys = {
    apiKey: clean(input.apiKey),
    apiSecret: clean(input.apiSecret),
    accessToken: clean(input.accessToken),
    accessTokenSecret: clean(input.accessTokenSecret),
  };
  for (const field of Object.keys(keys) as Array<keyof XKeys>) {
    const value = keys[field];
    if (!value) return { ok: false, error: `${FIELD_LABELS[field]} is missing.` };
    if (/^A{6,}/.test(value) || value.includes("%")) {
      return {
        ok: false,
        error: `The ${FIELD_LABELS[field]} field holds the app's Bearer Token. Agent OS needs the Access Token and Access Token Secret instead (console.x.com → the app → Keys and tokens → Access Token and Secret → Generate).`,
      };
    }
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(value)) {
      return {
        ok: false,
        error: `That doesn't look like an X ${FIELD_LABELS[field]}. Paste the value on its own, with no spaces or surrounding text.`,
      };
    }
  }
  // The easiest mix-up in X's token dialog: the Access Token pasted twice.
  // The secret beside it never has the `<digits>-` shape.
  if (keys.accessTokenSecret === keys.accessToken || /^\d{1,20}-/.test(keys.accessTokenSecret)) {
    return {
      ok: false,
      error:
        "The Access Token Secret field holds an Access Token (it starts with numbers and a dash). Copy the Access Token Secret shown next to the Access Token — it has no dash. If you've closed that dialog, generate the token again.",
    };
  }
  if (keys.apiSecret === keys.apiKey) {
    return { ok: false, error: "The Consumer Key was pasted twice. Paste the Consumer Secret in the second field." };
  }
  if (!/^\d{1,20}-[A-Za-z0-9]+$/.test(keys.accessToken)) {
    return {
      ok: false,
      error:
        "The Access Token should look like a number, a dash, then letters (for example 1234567890-AbCd…). Use the one under OAuth 1.0 keys, not the OAuth 2.0 Client ID or access token.",
    };
  }
  return { ok: true, keys };
}

/** The account id an OAuth 1.0a access token belongs to (`<user id>-<random>`). */
export function xUserIdFromAccessToken(accessToken: string): string | null {
  return /^(\d{1,20})-/.exec(accessToken.trim())?.[1] ?? null;
}

export function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `Authorization: OAuth …` for one request (query + form params signed; JSON bodies not). */
export function oauth1Header(input: {
  method: string;
  url: string;
  params?: Record<string, string>;
  keys: XKeys;
  nonce?: string;
  timestamp?: string;
}): string {
  const { keys } = input;
  const oauth: Record<string, string> = {
    oauth_consumer_key: keys.apiKey,
    oauth_nonce: input.nonce ?? randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: input.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_token: keys.accessToken,
    oauth_version: "1.0",
  };
  const url = new URL(input.url);
  const signed: Array<[string, string]> = [];
  url.searchParams.forEach((value, key) => signed.push([key, value]));
  for (const entry of Object.entries(input.params ?? {})) signed.push(entry);
  for (const entry of Object.entries(oauth)) signed.push(entry);
  const parameterString = signed
    .map(([key, value]) => [percentEncode(key), percentEncode(value)] as const)
    .sort(([ak, av], [bk, bv]) => (ak === bk ? compare(av, bv) : compare(ak, bk)))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const baseString = [
    input.method.toUpperCase(),
    percentEncode(`${url.protocol}//${url.host}${url.pathname}`),
    percentEncode(parameterString),
  ].join("&");
  const signingKey = `${percentEncode(keys.apiSecret)}&${percentEncode(keys.accessTokenSecret)}`;
  const signature = createHmac("sha1", signingKey).update(baseString).digest("base64");
  const header: Record<string, string> = { ...oauth, oauth_signature: signature };
  return `OAuth ${Object.keys(header)
    .sort()
    .map((key) => `${percentEncode(key)}="${percentEncode(header[key] ?? "")}"`)
    .join(", ")}`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const VERIFY_URL = "https://api.x.com/2/users/me?user.fields=username,name,subscription_type";

/**
 * Check the keys against X before storing them: one `GET /2/users/me` (billed
 * to the account, about a cent). Proves the keys sign, names the account, and
 * reads the `x-access-level` header X sends on OAuth 1.0a calls to catch a
 * token generated while the app was still read-only.
 */
export async function verifyXKeys(
  keys: XKeys,
  fetchImpl: FetchLike = fetch,
): Promise<
  | { ok: true; username: string; accessLevel: XAccessLevel | null }
  | { ok: false; status: 422 | 502; error: string }
> {
  let response: Response;
  try {
    response = await fetchImpl(VERIFY_URL, {
      method: "GET",
      headers: { Authorization: oauth1Header({ method: "GET", url: VERIFY_URL, keys }) },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, status: 502, error: "Couldn't reach X to check the keys. Try again in a moment." };
  }
  const body = (await response.json().catch(() => null)) as {
    data?: { username?: string };
    title?: string;
    detail?: string;
  } | null;
  if (response.status === 401) {
    return {
      ok: false,
      status: 422,
      error:
        "X didn't accept these keys. Check each one was copied in full from the same app (console.x.com → the app → Keys and tokens), and that none was regenerated afterwards.",
    };
  }
  if (response.status === 402 || /credit/i.test(`${body?.title ?? ""} ${body?.detail ?? ""}`)) {
    return {
      ok: false,
      status: 422,
      error:
        "The keys are right, but the X developer account has no credits, so X refuses every request. Buy credits at console.x.com (Billing → Credits), then connect again.",
    };
  }
  if (!response.ok || !body?.data?.username) {
    const detail = [body?.title, body?.detail].filter(Boolean).join(": ");
    return {
      ok: false,
      status: 422,
      error: `X refused the check (${response.status}${detail ? ` — ${detail}` : ""}).`,
    };
  }
  const accessLevel = parseXAccessLevel(response.headers.get("x-access-level"));
  if (accessLevel === "read") {
    return {
      ok: false,
      status: 422,
      error:
        "These keys can only read. In console.x.com, set the app's permissions to \"Read and write\" (or \"Read, write and Direct Messages\" if this agent should also handle DMs), then regenerate the Access Token and Secret (tokens made before the change stay read-only) and paste the new pair.",
    };
  }
  return { ok: true, username: body.data.username, accessLevel };
}

/**
 * The permission X granted the access token, from the `x-access-level` header
 * it sends on OAuth 1.0a calls: `read`, `read-write`, or
 * `read-write-directmessages`. Null when X didn't say.
 */
export type XAccessLevel = "read" | "read-write" | "read-write-directmessages";

export function parseXAccessLevel(value: string | null | undefined): XAccessLevel | null {
  const level = value?.trim().toLowerCase();
  return level === "read" || level === "read-write" || level === "read-write-directmessages" ? level : null;
}

/**
 * The account handle the connect stamped on the access-token secret's
 * `source` (`x-lane:<user id>[:<access level>]:@<handle>`). The runtime only
 * ever returns a MASKED value, so the source audit stamp is where the identity
 * line lives.
 */
export function xHandleFromSource(source: string | null | undefined): string | null {
  const match = /:@([A-Za-z0-9_]{1,30})$/.exec(source ?? "");
  return match ? `@${match[1]}` : null;
}

/** Whether the connected keys may read and send DMs, from the same stamp; null when unknown. */
export function xDmAccessFromSource(source: string | null | undefined): boolean | null {
  const match = /:(read|read-write|read-write-directmessages)(?::@|$)/.exec(source ?? "");
  if (!match) return null;
  return match[1] === "read-write-directmessages";
}

export function xSourceStamp(
  connectedBy: string,
  username: string | null,
  accessLevel: XAccessLevel | null = null,
): string {
  return [`x-lane:${connectedBy}`, accessLevel, username ? `@${username}` : null].filter(Boolean).join(":");
}
