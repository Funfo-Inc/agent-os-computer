/**
 * Claude Code on the agent computer's Anthropic API key, without the key.
 *
 * Settings → Keychain can hold an Anthropic API key (`ANTHROPIC_API_KEY`). The
 * server uses it for agents' `anthropic/*` models and an agent's commands
 * never see it (docs/security/shared-key-approval.md: the key is not staged).
 * Claude Code Cody runs the `claude` CLI as one of those commands, so it
 * cannot be handed the key itself without changing that promise: anyone who
 * can chat with Cody could read it.
 *
 * So Claude Code is pointed at this relay instead (`ANTHROPIC_BASE_URL`), with
 * a key of its own that names the agent (`claudeApiRelayToken`). The relay
 * checks that key, asks the Keychain's rule whether that agent may use the
 * Anthropic key (`sharedKeyUsable`, every call, so a change in Settings
 * applies at once), puts the real key on the request and sends it on to
 * Anthropic. The answer, a stream included, comes back unchanged.
 *
 * Claude Code runs on the key only for a message the person sent with API key
 * turned on in the model picker beside Send (claude-api-turn.ts): only that
 * message's commands are given a relay key, and nothing falls back to the key
 * when no Claude plan is connected.
 *
 * - It listens on the loopback address only, on a port the system picks when
 *   the server starts and before any agent can run a command. Agents' commands
 *   share the loopback (the sandbox has no network namespace of its own), and
 *   they end with the server (`--die-with-parent`), so none can hold the port
 *   first. The address reaches commands as `AGENT_OS_CLAUDE_API`
 *   (`agentCommandEnv`).
 * - In the Agent OS app on a Mac, a chat can work in a folder on the Mac, where
 *   the Mac's own Claude Code runs. The app points it at this same relay on
 *   the agent computer's main port, under `/claude-api` (server.ts, the local
 *   edition only: that port is reachable from the Mac and nowhere else).
 * - The relay key is an HMAC of the agent's slug and an end time under the
 *   gateway secret: it works for `CLAUDE_API_RELAY_TOKEN_TTL_MS`, and no longer
 *   once that secret is rotated. Whoever can read a command's environment in
 *   that message can spend as that agent until then, from inside this
 *   computer: the same reach as asking the agent to run `claude`. Outside this
 *   computer the relay key opens nothing.
 * - Only what Claude Code needs is passed on: messages, token counting and the
 *   model list. Not the Files or Batches APIs, which would show what other
 *   users of the same key stored there.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type ClientRequest,
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";

import { RESPONSE_ALREADY_SENT } from "@hono/node-server/utils/response";

import { ANTHROPIC_API_KEY_RE } from "./anthropic-key-format.js";
import { sharedKeyDeniedMessage, sharedKeyUsable } from "./shared-key-policy.js";

/** The relay's address, as an agent's commands are given it (`http://127.0.0.1:<port>`). */
export const CLAUDE_API_RELAY_ENV = "AGENT_OS_CLAUDE_API";

/** Where Claude Code's requests go once the real key is on them. */
export const ANTHROPIC_API_ORIGIN = "https://api.anthropic.com";

const TOKEN_PURPOSE = "claude-api-relay";
const TOKEN_PREFIX = "agentos-claude";

/**
 * How long a relay key works. A message's Claude Code run may go on for hours
 * in the background (its background work alone may take 3), and is never cut
 * off by its key running out first.
 */
export const CLAUDE_API_RELAY_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

// Same shape as AGENT_SLUG_PATTERN (tools/agent-admin.ts): no dots, so the
// token's parts split cleanly.
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/;
const EXPIRES_RE = /^\d{10}$/;

function signature(secret: string, agentSlug: string, expiresAt: string): string {
  return createHmac("sha256", secret).update(`${TOKEN_PURPOSE}\n${agentSlug}\n${expiresAt}`).digest("base64url");
}

/** The key Claude Code sends the relay for this agent, good for `CLAUDE_API_RELAY_TOKEN_TTL_MS` from `now`. */
export function claudeApiRelayToken(secret: string, agentSlug: string, now = Date.now()): string {
  const expiresAt = String(Math.floor((now + CLAUDE_API_RELAY_TOKEN_TTL_MS) / 1000));
  return `${TOKEN_PREFIX}.${agentSlug}.${expiresAt}.${signature(secret, agentSlug, expiresAt)}`;
}

/** The token's shape (the Mac app checks it again before a run on the Mac). */
export const CLAUDE_API_RELAY_TOKEN_RE = /^agentos-claude\.[a-z0-9-]{1,65}\.\d{10}\.[A-Za-z0-9_-]{43}$/;

/**
 * The agent a relay key was made for, or null when it was not made here or has
 * run out. Each secret is tried, so a key made before the gateway secret was
 * rotated still works while the previous one is kept
 * (`FUNFO_GATEWAY_SECRET_PREVIOUS`).
 */
export function claudeApiRelayAgent(
  secrets: readonly (string | null | undefined)[],
  token: string,
  now = Date.now(),
): string | null {
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== TOKEN_PREFIX) return null;
  const [, agentSlug, expiresAt, given] = parts as [string, string, string, string];
  if (!SLUG_RE.test(agentSlug) || !EXPIRES_RE.test(expiresAt)) return null;
  if (Number(expiresAt) * 1000 <= now) return null;
  const givenBytes = Buffer.from(given);
  for (const secret of secrets) {
    if (!secret) continue;
    const expected = Buffer.from(signature(secret, agentSlug, expiresAt));
    if (expected.length === givenBytes.length && timingSafeEqual(expected, givenBytes)) return agentSlug;
  }
  return null;
}

export type ClaudeApiKeyVerdict =
  | { ok: true; key: string }
  | { ok: false; reason: "no_key" | "not_approved" | "invalid_key"; message: string };

export const INVALID_ANTHROPIC_KEY_MESSAGE =
  "API key is turned on for this message, but what Settings → Keychain holds as the Anthropic API key is not an Anthropic API key (those start with sk-ant-). An owner or admin can replace it there with the whole key from the Claude Console, or the sender can turn API key off in the model picker beside Send to use the Claude plan connected on this agent's Claude Code card.";

export const NO_ANTHROPIC_KEY_MESSAGE =
  "API key is turned on for this message, but this agent computer has no Anthropic API key. An owner or admin can add one in Settings → Keychain, or the sender can turn API key off in the model picker beside Send to use the Claude plan connected on this agent's Claude Code card.";

/** May this agent's Claude Code run on the Keychain's Anthropic key, and which key is it? */
export function claudeApiKeyFor(
  agentSlug: string,
  env: Record<string, string | undefined> = process.env,
): ClaudeApiKeyVerdict {
  const key = env.ANTHROPIC_API_KEY?.trim();
  if (!key) return { ok: false, reason: "no_key", message: NO_ANTHROPIC_KEY_MESSAGE };
  if (!sharedKeyUsable("anthropic", agentSlug)) {
    return { ok: false, reason: "not_approved", message: sharedKeyDeniedMessage("anthropic") };
  }
  if (!ANTHROPIC_API_KEY_RE.test(key)) {
    return { ok: false, reason: "invalid_key", message: INVALID_ANTHROPIC_KEY_MESSAGE };
  }
  return { ok: true, key };
}

let relayUrl: string | null = null;

/** The running relay's address, or null when it is not running. */
export function claudeApiRelayUrl(): string | null {
  return relayUrl;
}

const ROUTES: ReadonlyArray<{ method: string; path: RegExp }> = [
  { method: "POST", path: /^\/v1\/messages$/ },
  { method: "POST", path: /^\/v1\/messages\/count_tokens$/ },
  { method: "GET", path: /^\/v1\/models$/ },
  { method: "GET", path: /^\/v1\/models\/[A-Za-z0-9._@:-]+$/ },
];

// Connection-level headers, and the caller's own credentials: never sent on.
const DROPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-api-key",
  "authorization",
]);

const DROPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** An answer in the shape of Anthropic's own errors, so Claude Code shows the message. */
function sendError(res: ServerResponse, status: number, type: string, message: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = JSON.stringify({ type: "error", error: { type, message } });
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

function relayKeyFrom(headers: IncomingHttpHeaders): string | null {
  const apiKey = headers["x-api-key"];
  if (typeof apiKey === "string" && apiKey.trim()) return apiKey.trim();
  const authorization = headers.authorization;
  const bearer = typeof authorization === "string" ? /^Bearer\s+(.+)$/i.exec(authorization.trim()) : null;
  return bearer?.[1]?.trim() || null;
}

export type ClaudeApiRelayOptions = {
  /** The secrets relay keys are checked against: the gateway secret, then the previous one. */
  secrets: () => readonly (string | null | undefined)[];
  /** Which key a call may use. Defaults to the Keychain's rule (`claudeApiKeyFor`). */
  keyFor?: (agentSlug: string) => ClaudeApiKeyVerdict;
  /** Defaults to Anthropic. Tests point it at a server of their own. */
  upstream?: string;
  host?: string;
  port?: number;
};

export type ClaudeApiRelay = { url: string; port: number; close: () => Promise<void> };

/**
 * Answers one request to the relay. `path` is the request's path and query as
 * the relay sees them: the request's own, or, on the agent computer's main
 * port, what follows `/claude-api` (server.ts).
 */
export type ClaudeApiRelayHandler = (req: IncomingMessage, res: ServerResponse, path?: string) => void;

export function claudeApiRelayHandler(options: ClaudeApiRelayOptions): ClaudeApiRelayHandler {
  const upstream = new URL(options.upstream ?? ANTHROPIC_API_ORIGIN);
  const keyFor = options.keyFor ?? ((agentSlug: string) => claudeApiKeyFor(agentSlug));
  return (req, res, path = req.url ?? "/") => {
    const fail = (status: number, type: string, message: string) => {
      // Nothing of a refused request is read or sent on.
      req.resume();
      sendError(res, status, type, message);
    };

    const relayKey = relayKeyFrom(req.headers);
    const agentSlug = relayKey ? claudeApiRelayAgent(options.secrets(), relayKey) : null;
    // 403, not 401: Claude Code (2.1.336) retries a 401 ten times over about
    // two and a half minutes, and gives up on a 403 at once with our message.
    if (!agentSlug) {
      return fail(
        403,
        "authentication_error",
        "This agent computer did not give out this key, or it has run out. Claude Code runs on the agent computer's Anthropic API key only for a message sent with API key turned on in the model picker beside Send: send the message again with it on.",
      );
    }

    let target: URL;
    try {
      target = new URL(path, "http://relay.invalid");
    } catch {
      return fail(400, "invalid_request_error", "The request's address could not be read.");
    }
    const method = (req.method ?? "GET").toUpperCase();
    if (!ROUTES.some((route) => route.method === method && route.path.test(target.pathname))) {
      return fail(404, "not_found_error", `${method} ${target.pathname} is not passed on by this agent computer.`);
    }

    const verdict = keyFor(agentSlug);
    if (!verdict.ok) return fail(403, "permission_error", verdict.message);

    const headers: OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || DROPPED_REQUEST_HEADERS.has(name)) continue;
      headers[name] = value;
    }
    headers["x-api-key"] = verdict.key;

    const destination = new URL(`${target.pathname}${target.search}`, upstream);
    const send = destination.protocol === "https:" ? httpsRequest : httpRequest;
    let outgoing: ClientRequest;
    try {
      outgoing = send(destination, { method, headers }, (answer) => {
        const answerHeaders: OutgoingHttpHeaders = {};
        for (const [name, value] of Object.entries(answer.headers)) {
          if (value === undefined || DROPPED_RESPONSE_HEADERS.has(name)) continue;
          answerHeaders[name] = value;
        }
        res.writeHead(answer.statusCode ?? 502, answerHeaders);
        answer.pipe(res);
        answer.on("error", () => res.destroy());
      });
    } catch (error) {
      // Node refuses the request before anything is sent (a header it cannot
      // carry, say). That will not change on a retry, and Claude Code retries
      // a 5xx for minutes, so say so at once with a 400 it gives up on.
      return fail(
        400,
        "invalid_request_error",
        `This agent computer could not send the request on to Anthropic: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    outgoing.on("error", (error) => {
      sendError(res, 502, "api_error", `Anthropic could not be reached from this agent computer: ${error.message}`);
    });
    // Claude Code stopped waiting: stop the call at Anthropic too.
    res.on("close", () => {
      if (!res.writableFinished) outgoing.destroy();
    });
    req.pipe(outgoing);
  };
}

/** Where the relay is served on the agent computer's main port, in the local edition (server.ts). */
export const CLAUDE_API_PATH = "/claude-api";

export function isClaudeApiPath(path: string): boolean {
  return path === CLAUDE_API_PATH || path.startsWith(`${CLAUDE_API_PATH}/`);
}

/**
 * The relay as a route of the main server, under `CLAUDE_API_PATH`. It answers
 * on Node's own request and response, so a stream goes back as it comes and
 * nothing of the body is read before it is sent on.
 */
export function claudeApiRelayRoute(options: ClaudeApiRelayOptions) {
  const handler = claudeApiRelayHandler(options);
  return (c: { env: unknown; req: { url: string } }): Response => {
    const { incoming, outgoing } = c.env as { incoming: IncomingMessage; outgoing: ServerResponse };
    // The path the router matched (dot segments resolved), not the raw one.
    const url = new URL(c.req.url);
    handler(incoming, outgoing, `${url.pathname.slice(CLAUDE_API_PATH.length) || "/"}${url.search}`);
    return RESPONSE_ALREADY_SENT;
  };
}

/**
 * Start the relay. The server awaits this before it builds any agent, so
 * every agent's commands are given its address.
 */
export async function startClaudeApiRelay(options: ClaudeApiRelayOptions): Promise<ClaudeApiRelay> {
  const handler = claudeApiRelayHandler(options);
  const server: Server = createServer((req, res) => handler(req, res));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;
  relayUrl = url;
  return {
    url,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        if (relayUrl === url) relayUrl = null;
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
