/**
 * Server-free helpers for the `meta-ads` connection lane (no `server-only`),
 * so the connect card and the unit tests can import them alongside the server
 * handler (`meta-ads-auth.ts`): the same split as `facebook-auth-parse.ts`.
 *
 * The lane holds ONE value per agent: an access token from a Meta app the
 * customer owns, which Meta's own ads server (`https://mcp.facebook.com/ads`)
 * takes as a bearer token. docs/integrations/meta-ads.md has the design.
 */

export const META_ADS_MCP_URL = "https://mcp.facebook.com/ads";
/** One pinned Graph API version, for the token's own details (`debug_token`). */
export const META_ADS_GRAPH_BASE = "https://graph.facebook.com/v27.0";
export const META_ADS_TOKEN_KEY = "META_ADS_TOKEN";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** What the token may do: `read` (`ads_read`) or `manage` (`ads_management`). */
export type MetaAdsAccess = "read" | "manage";

export const META_ADS_INVALID_TOKEN =
  "That doesn't look like a Meta access token. It starts with EAA and is one long run of letters and digits: generate it again and paste it whole.";
export const META_ADS_APP_TOKEN =
  "That is an app token (it has a | in it), which Meta's ads server doesn't take. Generate a system user's token in Business settings, or a user token in the Graph API Explorer, and paste that one.";

/**
 * Trim a pasted token; null when the shape is wrong. Meta's user and system
 * user tokens start with `EA` and hold letters and digits only. The bounds are
 * loose on purpose: Meta has lengthened them before.
 */
export function normalizeMetaAdsToken(raw: unknown): { ok: true; token: string } | { ok: false; error: string } {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { ok: false, error: "The token is required." };
  if (value.includes("|")) return { ok: false, error: META_ADS_APP_TOKEN };
  if (!/^EA[A-Za-z0-9_-]{40,1200}$/.test(value)) return { ok: false, error: META_ADS_INVALID_TOKEN };
  return { ok: true, token: value };
}

/**
 * Meta's read tools by name: `ads_get_…`, `ads_insights_…`,
 * `ads_library_search`, and one area word before the verb. MUST equal
 * `READ_NAME` in apps/mastra-runtime/src/tools/meta-ads.ts, which decides what
 * the agent may call in a task's run (the test pins the two to one source).
 */
export const META_ADS_READ_NAME =
  /^ads_(?:(?:get|list|search|insights)(?:_|$)|library_search$|[a-z]+_(?:get|list|search)(?:_|$))/;

/**
 * A word that changes something, anywhere in the name: `ads_get_or_create_…`
 * starts like a read and is none. MUST equal `CHANGE_WORD` in that runtime file.
 */
export const META_ADS_CHANGE_WORD =
  /(?:^|_)(?:and|or|create|update|delete|remove|activate|deactivate|pause|resume|boost|add|edit|publish|upload|duplicate|archive|apply|assign|send|import|sync|enable|disable|start|stop|launch|submit|replace|modify|write)(?:_|$)/;

/** Whether one of Meta's tools only reads. A name this doesn't know is a change. */
export function isMetaAdsReadTool(metaToolName: string, annotations?: { readOnlyHint?: unknown } | null): boolean {
  if (annotations?.readOnlyHint === true) return true;
  if (annotations?.readOnlyHint === false) return false;
  return META_ADS_READ_NAME.test(metaToolName) && !META_ADS_CHANGE_WORD.test(metaToolName);
}

/**
 * What the token may do, from the scopes Meta reports for it. Without them
 * (Meta did not answer the details request), from the tools its server
 * offered: a token that only reads is offered no change tools.
 */
export function metaAdsAccessFrom(input: { scopes: string[] | null; changeToolCount: number }): MetaAdsAccess {
  if (input.scopes) return input.scopes.includes("ads_management") ? "manage" : "read";
  return input.changeToolCount > 0 ? "manage" : "read";
}

export type MetaAdsTokenDetails = {
  /** When the token stops working, in seconds since the epoch; 0 = never. Null when Meta didn't say. */
  expiresAt: number | null;
  scopes: string[] | null;
};

/**
 * Read Meta's answer to `debug_token`. Everything is optional: a system
 * user's token can be refused this lookup while Meta's ads server takes it,
 * so an answer we can't read means "unknown", never "refused".
 */
export function parseMetaAdsTokenDetails(body: unknown): MetaAdsTokenDetails {
  const data = (body as { data?: Record<string, unknown> } | null)?.data;
  if (!data || typeof data !== "object") return { expiresAt: null, scopes: null };
  const expires = data.expires_at;
  const scopes = Array.isArray(data.scopes)
    ? data.scopes.filter((scope): scope is string => typeof scope === "string")
    : null;
  return {
    expiresAt: typeof expires === "number" && Number.isFinite(expires) && expires >= 0 ? Math.floor(expires) : null,
    scopes: scopes && scopes.length > 0 ? scopes : null,
  };
}

/**
 * The audit stamp on the stored secret. It also carries what the card shows,
 * because the value itself never comes back out:
 * `meta-ads-lane:<user>:<read|manage>:<expiresAt or 0 or ->:<tool count>`.
 */
export function metaAdsSourceStamp(
  connectedBy: string,
  info: { access: MetaAdsAccess; expiresAt: number | null; toolCount: number },
): string {
  const expires = info.expiresAt === null ? "-" : String(info.expiresAt);
  return ["meta-ads-lane", connectedBy, info.access, expires, String(info.toolCount)].join(":");
}

export function metaAdsInfoFromSource(
  source: string | null | undefined,
): { access: MetaAdsAccess; expiresAt: number | null; toolCount: number } | null {
  const match = /^meta-ads-lane:[^:]*:(read|manage):(-|\d+):(\d+)$/.exec(source ?? "");
  if (!match) return null;
  return {
    access: match[1] as MetaAdsAccess,
    expiresAt: match[2] === "-" ? null : Number(match[2]),
    toolCount: Number(match[3]),
  };
}

/** Whether a recorded expiry has passed. `0` (never) and null (unknown) have not. */
export function metaAdsTokenExpired(expiresAt: number | null, nowMs: number): boolean {
  return typeof expiresAt === "number" && expiresAt > 0 && expiresAt * 1000 <= nowMs;
}

/** What Meta's server answered when the token was tried. */
export type MetaAdsServerAnswer =
  | { kind: "tools"; names: string[]; annotations: Record<string, { readOnlyHint?: unknown } | null> }
  | { kind: "refused"; status: number; detail: string }
  | { kind: "unreachable"; detail: string };

export type MetaAdsTokenCheck =
  | { ok: true; toolCount: number; changeToolCount: number }
  | { ok: false; status: 422 | 502; error: string };

export const META_ADS_REFUSED =
  "Meta's ads server did not accept this token. Check, in this order: the system user has the Employee role (Meta refuses a token from one with the Admin role); the token has ads_mcp_management together with ads_read or ads_management; the app has the \"Create and manage ads with ads MCP server\" use case; the token hasn't expired.";
export const META_ADS_NO_TOOLS =
  "Meta's ads server accepted the token but offered no tools. The token needs ads_read or ads_management next to ads_mcp_management: add it on the app's ads use case, then generate the token again.";

/** Turn the server's answer into the connect result. The server name prefix is stripped by the caller. */
export function judgeMetaAdsAnswer(answer: MetaAdsServerAnswer): MetaAdsTokenCheck {
  if (answer.kind === "refused") return { ok: false, status: 422, error: META_ADS_REFUSED };
  if (answer.kind === "unreachable") {
    return {
      ok: false,
      status: 502,
      error: `Couldn't reach Meta's ads server just now (${answer.detail}). Try again in a minute.`,
    };
  }
  if (answer.names.length === 0) return { ok: false, status: 422, error: META_ADS_NO_TOOLS };
  const changeToolCount = answer.names.filter(
    (name) => !isMetaAdsReadTool(name, answer.annotations[name] ?? null),
  ).length;
  return { ok: true, toolCount: answer.names.length, changeToolCount };
}

// --- asking Meta's server -------------------------------------------------------

const MCP_PROTOCOL_VERSION = "2025-03-26";
const MAX_TOOL_PAGES = 10;

/** One JSON-RPC message out of an answer that is plain JSON or a server-sent event stream. */
function readRpcMessage(text: string, contentType: string, id: number): Record<string, unknown> | null {
  const pick = (value: unknown): Record<string, unknown> | null => {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      if (item && typeof item === "object" && (item as { id?: unknown }).id === id) {
        return item as Record<string, unknown>;
      }
    }
    return null;
  };
  if (contentType.includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      try {
        const hit = pick(JSON.parse(line.slice(5).trim()));
        if (hit) return hit;
      } catch {
        // A keep-alive or a partial line: not the answer.
      }
    }
    return null;
  }
  try {
    return pick(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Try the token on Meta's ads server the way an agent's turn does: the MCP
 * handshake, then the tool list. Written against `fetch` (not an MCP client
 * library) so the answer to a refused token is read from the HTTP status
 * itself, and so the test can stand in for Meta.
 */
export async function askMetaAdsServer(token: string, fetchImpl: FetchLike = fetch): Promise<MetaAdsServerAnswer> {
  let sessionId: string | null = null;
  let protocol = MCP_PROTOCOL_VERSION;
  let nextId = 1;

  const post = async (
    method: string,
    params: Record<string, unknown> | undefined,
    notification = false,
  ): Promise<{ status: number; message: Record<string, unknown> | null; text: string }> => {
    const id = nextId++;
    const res = await fetchImpl(META_ADS_MCP_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...(method === "initialize" ? {} : { "mcp-protocol-version": protocol }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...(notification ? {} : { id }), method, ...(params ? { params } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text().catch(() => "");
    sessionId = res.headers.get("mcp-session-id") ?? sessionId;
    return {
      status: res.status,
      message: notification ? null : readRpcMessage(text, res.headers.get("content-type") ?? "", id),
      text,
    };
  };

  try {
    const init = await post("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "agent-os", version: "1.0.0" },
    });
    if (init.status === 401 || init.status === 403) {
      return { kind: "refused", status: init.status, detail: init.text.slice(0, 300) };
    }
    const initResult = init.message?.result as { protocolVersion?: unknown } | undefined;
    if (init.status >= 400 || !initResult) {
      return { kind: "unreachable", detail: `HTTP ${init.status}` };
    }
    if (typeof initResult.protocolVersion === "string") protocol = initResult.protocolVersion;
    await post("notifications/initialized", undefined, true);

    const names: string[] = [];
    const annotations: Record<string, { readOnlyHint?: unknown } | null> = {};
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
      const listed = await post("tools/list", cursor ? { cursor } : {});
      if (listed.status === 401 || listed.status === 403) {
        return { kind: "refused", status: listed.status, detail: listed.text.slice(0, 300) };
      }
      const result = listed.message?.result as { tools?: unknown; nextCursor?: unknown } | undefined;
      if (listed.status >= 400 || !result) {
        return { kind: "unreachable", detail: `HTTP ${listed.status}` };
      }
      for (const tool of Array.isArray(result.tools) ? result.tools : []) {
        const name = (tool as { name?: unknown })?.name;
        if (typeof name !== "string" || !name) continue;
        names.push(name);
        const hint = (tool as { annotations?: { readOnlyHint?: unknown } })?.annotations;
        annotations[name] = hint && typeof hint === "object" ? hint : null;
      }
      cursor = typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return { kind: "tools", names, annotations };
  } catch (err) {
    return { kind: "unreachable", detail: err instanceof Error ? err.message.slice(0, 200) : "no answer" };
  }
}

/**
 * The token's own details from the Graph API (`debug_token`, asked with the
 * token itself). Best effort: any failure is "unknown", and the connect goes
 * ahead on the ads server's answer alone.
 */
export async function fetchMetaAdsTokenDetails(token: string, fetchImpl: FetchLike = fetch): Promise<MetaAdsTokenDetails> {
  try {
    const url = new URL(`${META_ADS_GRAPH_BASE}/debug_token`);
    url.searchParams.set("input_token", token);
    url.searchParams.set("access_token", token);
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { expiresAt: null, scopes: null };
    return parseMetaAdsTokenDetails(await res.json().catch(() => null));
  } catch {
    return { expiresAt: null, scopes: null };
  }
}
