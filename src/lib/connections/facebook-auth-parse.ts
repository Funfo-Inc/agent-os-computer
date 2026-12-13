import { createHmac } from "node:crypto";

/**
 * Pure helpers for the `facebook` connection lane: pasted-key parsing and the
 * connect-time exchange that turns a Graph API Explorer token into a Page
 * token. Split out of `facebook-auth.ts` (which is `server-only`) so they are
 * unit-testable.
 *
 * The customer makes their OWN Meta app (developers.facebook.com, the "Manage
 * everything on your Page" use case) and pastes three things: the App ID, the
 * App Secret, and a user token generated for that app in the Graph API
 * Explorer. Connect then:
 *
 * 1. reads the token with `debug_token` (signed as the app): is it valid, made
 *    for THIS app, and does it carry the Page permissions;
 * 2. swaps an Explorer token (about an hour) for a long-lived user token;
 * 3. lists the Pages that token manages (`/me/accounts`). A Page token read
 *    with a long-lived user token doesn't expire, so the agent keeps working
 *    until the person loses their role on the Page, changes their password or
 *    removes the app;
 * 4. picks the Page (the only one, or the one the person chose) and checks the
 *    Page token with one read.
 *
 * Only the Page token, the Page id and the app's keys are stored; the user
 * token is never kept. The runtime reads them in
 * apps/mastra-runtime/src/tools/facebook-api.ts.
 */

/** The Graph API version the runtime's `facebook_*` tools pin too (facebook-api.ts). */
export const FACEBOOK_GRAPH_BASE = "https://graph.facebook.com/v25.0";

/** Posting needs these three; the Explorer lists them by these names. */
export const FACEBOOK_REQUIRED_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"] as const;
/** Reading and answering comments needs these two as well. */
export const FACEBOOK_COMMENT_SCOPES = ["pages_read_user_content", "pages_manage_engagement"] as const;
/** Changing the Page's info, cover and profile picture (`facebook_page_update`) needs this one. */
export const FACEBOOK_SETTINGS_SCOPE = "pages_manage_metadata";

export type FacebookKeys = { appId: string; appSecret: string; userToken: string };

export type FacebookKeysParse = { ok: true; keys: FacebookKeys } | { ok: false; error: string };

/** Tolerate how keys arrive from a terminal or an env file: quotes, a `NAME=` prefix. */
function clean(raw: unknown): string {
  let value = typeof raw === "string" ? raw.trim() : "";
  value = value.replace(/^(?:export\s+)?[A-Z][A-Z0-9_]*\s*[=:]\s*/, "").trim();
  value = value.replace(/^["'`]|["'`]$/g, "").trim();
  return value;
}

/**
 * Accept the three pasted values, or say which one is wrong. The shape checks
 * stay permissive (Meta's formats are Meta's to change), except where a common
 * mix-up is recognizable: an app token (`<app id>|<secret>`), a token pasted
 * where the secret goes, or the same value twice.
 */
export function parseFacebookKeys(input: Partial<Record<keyof FacebookKeys, unknown>>): FacebookKeysParse {
  const keys: FacebookKeys = {
    appId: clean(input.appId),
    appSecret: clean(input.appSecret),
    userToken: clean(input.userToken),
  };
  if (!keys.appId) return { ok: false, error: "The App ID is missing." };
  if (!keys.appSecret) return { ok: false, error: "The App Secret is missing." };
  if (!keys.userToken) return { ok: false, error: "The access token is missing." };
  if (!/^\d{6,25}$/.test(keys.appId)) {
    return {
      ok: false,
      error: "The App ID is a number, like 1234567890123456 (App settings → Basic, or the top of the app's dashboard).",
    };
  }
  if (/^EAA/.test(keys.appSecret) || keys.appSecret.length > 64) {
    return {
      ok: false,
      error:
        "The App Secret field holds an access token. The App Secret is under App settings → Basic: press Show next to it and copy that.",
    };
  }
  if (!/^[A-Za-z0-9]{16,64}$/.test(keys.appSecret)) {
    return {
      ok: false,
      error: "That doesn't look like an App Secret (32 letters and numbers, from App settings → Basic → Show).",
    };
  }
  if (keys.appSecret === keys.appId) {
    return { ok: false, error: "The App ID was pasted twice. Paste the App Secret in the second field." };
  }
  if (keys.userToken.includes("|")) {
    return {
      ok: false,
      error:
        "That's an app token (App ID|secret). Agent OS needs a user token: in the Graph API Explorer, leave \"User or Page\" on User Token, press Generate Access Token, and copy the token it shows.",
    };
  }
  if (keys.userToken === keys.appSecret) {
    return { ok: false, error: "The App Secret was pasted where the access token goes. Copy the token from the Graph API Explorer." };
  }
  if (!/^[A-Za-z0-9_-]{40,1000}$/.test(keys.userToken)) {
    return {
      ok: false,
      error:
        "That doesn't look like a Facebook access token (a long string that usually starts with EAA). Copy the whole token from the Graph API Explorer, with no spaces.",
    };
  }
  return { ok: true, keys };
}

export function facebookAppSecretProof(accessToken: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(accessToken).digest("hex");
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type FacebookPageChoice = { id: string; name: string; category: string | null };

export type FacebookConnectResult =
  | {
      ok: true;
      page: { id: string; name: string; url: string | null };
      pageToken: string;
      /** Whether the token may read and answer comments (`pages_read_user_content` + `pages_manage_engagement`). */
      commentsAccess: boolean;
      /** Whether the token may change the Page's info, cover and profile picture (`pages_manage_metadata`). */
      settingsAccess: boolean;
    }
  | { ok: false; status: 422 | 502; error: string }
  /** The token manages several Pages: the person picks one and connects again with `pageId`. */
  | { ok: "choose"; pages: FacebookPageChoice[] };

type GraphError = { error?: { message?: string; code?: number; error_subcode?: number } };

type DebugTokenBody = GraphError & {
  data?: {
    app_id?: string;
    type?: string;
    is_valid?: boolean;
    expires_at?: number;
    scopes?: string[];
    profile_id?: string;
    error?: { message?: string };
  };
};

type AccountsBody = GraphError & {
  data?: Array<{ id?: string; name?: string; category?: string; access_token?: string; tasks?: string[] }>;
};

const UNREACHABLE = { ok: false, status: 502, error: "Couldn't reach Facebook to check the keys. Try again in a moment." } as const;

async function graphGet<T>(
  path: string,
  query: Record<string, string>,
  fetchImpl: FetchLike,
): Promise<{ ok: true; status: number; body: T } | { ok: false }> {
  const url = new URL(`${FACEBOOK_GRAPH_BASE}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  try {
    const response = await fetchImpl(url.toString(), { method: "GET", signal: AbortSignal.timeout(15_000) });
    const body = (await response.json().catch(() => ({}))) as T;
    return { ok: true, status: response.status, body };
  } catch {
    return { ok: false };
  }
}

function graphMessage(body: GraphError | null | undefined): string {
  return body?.error?.message?.trim() || "";
}

/**
 * Check the pasted keys with Facebook and come back with the Page token to
 * store — or the Pages to choose from, or the step the person has to take.
 */
export async function connectFacebookPage(
  keys: FacebookKeys,
  pageId: string | null,
  fetchImpl: FetchLike = fetch,
): Promise<FacebookConnectResult> {
  const appToken = `${keys.appId}|${keys.appSecret}`;

  // 1. What is this token? Signed as the app, so a wrong App Secret fails here.
  const debug = await graphGet<DebugTokenBody>("/debug_token", { input_token: keys.userToken, access_token: appToken }, fetchImpl);
  if (!debug.ok) return UNREACHABLE;
  if (debug.body.error || !debug.body.data) {
    const message = graphMessage(debug.body);
    if (/secret|signature|invalid oauth access token|app_id|application/i.test(message) || debug.body.error?.code === 190 || debug.body.error?.code === 101) {
      return {
        ok: false,
        status: 422,
        error:
          "Facebook didn't accept the App ID and App Secret together. Copy both from the same app's App settings → Basic (press Show next to the App Secret).",
      };
    }
    return { ok: false, status: 422, error: `Facebook refused the check${message ? `: ${message}` : ` (${debug.status})`}.` };
  }
  const info = debug.body.data;
  if (info.is_valid === false) {
    return {
      ok: false,
      status: 422,
      error:
        "That token has expired or was signed out. Tokens from the Graph API Explorer last about an hour: press Generate Access Token again and paste the new one straight away.",
    };
  }
  if (info.app_id && info.app_id !== keys.appId) {
    return {
      ok: false,
      status: 422,
      error:
        "That token was made for a different app. In the Graph API Explorer, choose your app under \"Meta App\" first, then press Generate Access Token.",
    };
  }
  const type = (info.type ?? "USER").toUpperCase();
  if (type === "APP") {
    return {
      ok: false,
      status: 422,
      error:
        "That's an app token. Agent OS needs a user token: in the Graph API Explorer, leave \"User or Page\" on User Token and press Generate Access Token.",
    };
  }
  const scopes = new Set(info.scopes ?? []);
  const missing = FACEBOOK_REQUIRED_SCOPES.filter((scope) => !scopes.has(scope));
  if (missing.length > 0) {
    return {
      ok: false,
      status: 422,
      error: `The token is missing ${missing.map((scope) => `\`${scope}\``).join(", ")}. In the Graph API Explorer, add ${missing.length === 1 ? "it" : "them"} under Permissions, press Generate Access Token again and allow ${missing.length === 1 ? "it" : "them"} in Facebook's dialog, then paste the new token.`,
    };
  }
  const commentsAccess = FACEBOOK_COMMENT_SCOPES.every((scope) => scopes.has(scope));
  const settingsAccess = scopes.has(FACEBOOK_SETTINGS_SCOPE);
  const neverExpires = info.expires_at === 0;

  let chosen: { id: string; token: string };
  if (type === "PAGE") {
    // A Page token that never expires (made from a long-lived user token, or a
    // system user's) works as it is. One from the Explorer expires within the
    // hour and can't be extended, so the user token is the one to paste.
    if (!neverExpires || !info.profile_id) {
      return {
        ok: false,
        status: 422,
        error:
          "That's a Page token, and it expires within the hour. In the Graph API Explorer, set \"User or Page\" back to User Token, generate it, and paste that one: Agent OS makes a Page token that doesn't expire from it.",
      };
    }
    if (pageId && pageId !== info.profile_id) {
      return { ok: false, status: 422, error: "That Page token belongs to a different Page." };
    }
    chosen = { id: info.profile_id, token: keys.userToken };
  } else {
    // 2. Swap an Explorer token for a long-lived one; a token that already
    // never expires (a system user's) is used as it is.
    let userToken = keys.userToken;
    if (!neverExpires) {
      const exchange = await graphGet<GraphError & { access_token?: string }>(
        "/oauth/access_token",
        {
          grant_type: "fb_exchange_token",
          client_id: keys.appId,
          client_secret: keys.appSecret,
          fb_exchange_token: keys.userToken,
        },
        fetchImpl,
      );
      if (!exchange.ok) return UNREACHABLE;
      if (!exchange.body.access_token) {
        const message = graphMessage(exchange.body);
        return {
          ok: false,
          status: 422,
          error: `Facebook wouldn't extend the token${message ? `: ${message}` : ""}. Generate a new one in the Graph API Explorer and connect again.`,
        };
      }
      userToken = exchange.body.access_token;
    }

    // 3. The Pages it manages, each with its Page token.
    const accounts = await graphGet<AccountsBody>(
      "/me/accounts",
      {
        fields: "id,name,category,access_token,tasks",
        limit: "100",
        access_token: userToken,
        appsecret_proof: facebookAppSecretProof(userToken, keys.appSecret),
      },
      fetchImpl,
    );
    if (!accounts.ok) return UNREACHABLE;
    if (accounts.body.error) {
      return { ok: false, status: 422, error: `Facebook wouldn't list the Pages: ${graphMessage(accounts.body)}` };
    }
    const pages = (accounts.body.data ?? []).filter(
      (page): page is { id: string; name?: string; category?: string; access_token: string; tasks?: string[] } =>
        typeof page.id === "string" &&
        typeof page.access_token === "string" &&
        // Posting needs the CREATE_CONTENT task; Facebook leaves `tasks` out for some Page roles.
        (!Array.isArray(page.tasks) || page.tasks.includes("CREATE_CONTENT")),
    );
    if (pages.length === 0) {
      return {
        ok: false,
        status: 422,
        error:
          "No Page this token can post on. In Facebook's dialog after Generate Access Token, tick the Page (\"Edit previous settings\" if you've allowed the app before), and check that your Facebook account has full control of the Page (the Page's Settings → Page access). If the Page belongs to a business portfolio and still doesn't appear, add `business_management` to the token's permissions too.",
      };
    }
    if (pageId) {
      const match = pages.find((page) => page.id === pageId);
      if (!match) return { ok: false, status: 422, error: "That Page isn't one this token can post on. Choose one from the list." };
      chosen = { id: match.id, token: match.access_token };
    } else if (pages.length === 1) {
      chosen = { id: pages[0]!.id, token: pages[0]!.access_token };
    } else {
      return {
        ok: "choose",
        pages: pages.map((page) => ({ id: page.id, name: page.name?.trim() || page.id, category: page.category ?? null })),
      };
    }
  }

  // 4. One read as the Page proves the Page token works and names the Page.
  const page = await graphGet<GraphError & { id?: string; name?: string; link?: string }>(
    `/${chosen.id}`,
    { fields: "id,name,link", access_token: chosen.token, appsecret_proof: facebookAppSecretProof(chosen.token, keys.appSecret) },
    fetchImpl,
  );
  if (!page.ok) return UNREACHABLE;
  if (page.body.error || !page.body.id) {
    return { ok: false, status: 422, error: `Facebook refused the Page token: ${graphMessage(page.body) || page.status}.` };
  }
  return {
    ok: true,
    page: { id: page.body.id, name: page.body.name?.trim() || page.body.id, url: page.body.link ?? null },
    pageToken: chosen.token,
    commentsAccess,
    settingsAccess,
  };
}

/**
 * The audit stamp the connect puts on the stored values' `source`:
 * `facebook-lane:<connected by>:<page id>:<access>:<url-encoded Page name>`,
 * where `<access>` is `posts`, then `+comments` and `+settings` when the
 * token carries those permissions. The runtime only ever returns MASKED
 * values, so the stamp is where the card's "Posting on <Page>" line comes from.
 */
export function facebookSourceStamp(
  connectedBy: string,
  page: { id: string; name: string },
  access: { commentsAccess: boolean; settingsAccess: boolean },
): string {
  const scopes = ["posts", access.commentsAccess ? "comments" : null, access.settingsAccess ? "settings" : null]
    .filter(Boolean)
    .join("+");
  return ["facebook-lane", connectedBy, page.id, scopes, encodeURIComponent(page.name)].join(":");
}

export function facebookPageFromSource(
  source: string | null | undefined,
): { pageId: string; pageName: string; commentsAccess: boolean; settingsAccess: boolean } | null {
  const match = /^facebook-lane:[^:]*:(\d+):([a-z+]+):(.*)$/.exec(source ?? "");
  if (!match) return null;
  let pageName = match[3] ?? "";
  try {
    pageName = decodeURIComponent(pageName);
  } catch {
    // Keep the raw text if it was cut mid-escape.
  }
  const access = new Set(match[2]!.split("+"));
  return { pageId: match[1]!, pageName, commentsAccess: access.has("comments"), settingsAccess: access.has("settings") };
}
