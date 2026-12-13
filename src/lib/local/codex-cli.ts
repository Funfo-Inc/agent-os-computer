import "server-only";

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import { isLocalEdition } from "@/lib/local-edition";

import { displayPath, findCliBinary } from "./find-cli";
import { bridgeRequest, hostBridge } from "./host-bridge";
import { jwtExpiryMs } from "./jwt-expiry";

/**
 * The Codex CLI installed and signed in on the same machine as a local edition.
 *
 * A person who already uses Codex has signed in to ChatGPT once. A local
 * edition can run its agents on that same sign-in, so there is nothing to
 * connect: it asks the CLI who is signed in, and reads the CLI's access token
 * each time an agent needs one.
 *
 * The CLI stays the only owner of the sign-in. This never refreshes the
 * token itself: OpenAI's refresh tokens are single-use, so two programs that
 * both refresh one sign-in sign each other out. When the token is about to
 * expire, this asks the CLI to renew its own sign-in (`account/read` with
 * `refreshToken`), then reads the new token. Nothing is copied or stored.
 *
 * This is the only file that touches the CLI. Where the web app runs on the
 * machine that has Codex, it starts the CLI and reads its file itself. In the
 * Mac app's VM it asks the host bridge for the same two things
 * (`./host-bridge`), and the rules above hold there too: the bridge starts
 * the CLI and reads the token as it is, and renews nothing itself.
 */

const PROBE_TIMEOUT_MS = 15_000;
/** Renew when the token has less than this left. */
const RENEW_BEFORE_EXPIRY_MS = 5 * 60_000;

export type CodexCliAccount =
  | {
      available: true;
      email: string | null;
      planType: string | null;
      version: string | null;
      /** Where the CLI is, written with `~` for the home folder. */
      path: string;
    }
  | {
      available: false;
      reason: "not-local" | "not-installed" | "signed-out" | "not-chatgpt" | "error";
      detail?: string;
      /** Known whenever the CLI was found, signed in or not. */
      path?: string;
      version?: string | null;
    };

export type CodexCliToken =
  | { ok: true; accessToken: string; accountId: string | null; expiresAt: number | null }
  | { ok: false; error: string };

function codexHome(): string {
  return process.env.CODEX_HOME?.trim() || path.join(homedir(), ".codex");
}

function findCodexBinary(): Promise<string | null> {
  return findCliBinary("codex", process.env.LOCAL_CODEX_BIN);
}

type AccountAnswer = {
  userAgent: string | null;
  account: { type?: string; email?: string; planType?: string } | null;
};

/**
 * Start the CLI's app server, ask who is signed in, and stop it. With
 * `renew`, the CLI refreshes its own sign-in before answering.
 */
function askCodexHere(binary: string, renew: boolean): Promise<AccountAnswer> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ["app-server"], { stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let userAgent: string | null = null;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      lines.close();
      child.kill();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("Codex did not answer in time"))),
      PROBE_TIMEOUT_MS,
    );
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);

    child.on("error", (err) => finish(() => reject(err)));
    child.on("exit", () => finish(() => reject(new Error("Codex stopped before answering"))));
    child.stdin.on("error", () => undefined);
    lines.on("line", (line) => {
      let message: { id?: number; result?: Record<string, unknown>; error?: { message?: string } };
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message.id === 0) {
        if (message.error) {
          finish(() => reject(new Error(message.error?.message ?? "Codex refused to start")));
          return;
        }
        userAgent = typeof message.result?.userAgent === "string" ? message.result.userAgent : null;
        send({ method: "initialized" });
        send({ id: 1, method: "account/read", params: { refreshToken: renew } });
      } else if (message.id === 1) {
        if (message.error) {
          finish(() => reject(new Error(message.error?.message ?? "Codex could not read its account")));
          return;
        }
        const account = (message.result?.account ?? null) as AccountAnswer["account"];
        finish(() => resolve({ userAgent, account }));
      }
    });
    send({
      id: 0,
      method: "initialize",
      params: { clientInfo: CLIENT_INFO },
    });
  });
}

const CLIENT_INFO = { name: "agent-os-local", title: "Agent OS", version: "1" };

type Asked = { found: false } | ({ found: true; path: string } & AccountAnswer);

/** Ask Codex who is signed in: here, or through the host bridge. Throws when it is installed but does not answer. */
async function askCodex(renew: boolean): Promise<Asked> {
  if (!hostBridge()) {
    const binary = await findCodexBinary();
    if (!binary) return { found: false };
    return { found: true, path: displayPath(binary), ...(await askCodexHere(binary, renew)) };
  }
  // The bridge sends all three messages at once and returns Codex's answers
  // up to the reply to the last one. Codex answers them in order.
  const answer = await bridgeRequest<{ installed: boolean; path?: string; answered?: boolean; lines?: string[] }>(
    "/host/rpc",
    {
      tool: "codex",
      args: ["app-server"],
      lines: [
        JSON.stringify({ id: 0, method: "initialize", params: { clientInfo: CLIENT_INFO } }),
        JSON.stringify({ method: "initialized" }),
        JSON.stringify({ id: 1, method: "account/read", params: { refreshToken: renew } }),
      ],
      untilId: 1,
    },
    PROBE_TIMEOUT_MS + 5_000,
  );
  if (!answer.installed) return { found: false };
  let userAgent: string | null = null;
  for (const line of answer.lines ?? []) {
    let message: { id?: number; result?: Record<string, unknown>; error?: { message?: string } };
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.id === 0) {
      if (message.error) throw new Error(message.error.message ?? "Codex refused to start");
      userAgent = typeof message.result?.userAgent === "string" ? message.result.userAgent : null;
    } else if (message.id === 1) {
      if (message.error) throw new Error(message.error.message ?? "Codex could not read its account");
      const account = (message.result?.account ?? null) as AccountAnswer["account"];
      return { found: true, path: answer.path ?? "codex", userAgent, account };
    }
  }
  throw new Error("Codex did not answer in time");
}

/** Who is signed in to the Codex CLI on this machine, if anyone. */
export async function codexCliAccount(): Promise<CodexCliAccount> {
  if (!isLocalEdition()) return { available: false, reason: "not-local" };
  let asked: Asked;
  try {
    asked = await askCodex(false);
  } catch (err) {
    return { available: false, reason: "error", detail: err instanceof Error ? err.message : String(err) };
  }
  if (!asked.found) return { available: false, reason: "not-installed" };
  const { path: found, userAgent, account } = asked;
  const version = userAgent?.match(/\/([^\s]+)/)?.[1] ?? null;
  if (!account) return { available: false, reason: "signed-out", path: found, version };
  // An API-key sign-in is not a ChatGPT plan; that key goes in Keychain instead.
  if (account.type !== "chatgpt") return { available: false, reason: "not-chatgpt", path: found, version };
  return {
    available: true,
    email: account.email ?? null,
    planType: account.planType ?? null,
    version,
    path: found,
  };
}

type StoredToken = { accessToken: string; accountId: string | null; expiresAt: number | null };

async function readStoredToken(): Promise<StoredToken | null> {
  if (hostBridge()) {
    const answer = await bridgeRequest<{ signedIn: boolean; accessToken?: string; accountId?: string }>(
      "/host/codex-token",
    ).catch(() => null);
    if (!answer?.signedIn || !answer.accessToken) return null;
    return {
      accessToken: answer.accessToken,
      accountId: answer.accountId ?? null,
      expiresAt: jwtExpiryMs(answer.accessToken),
    };
  }
  let raw: string;
  try {
    raw = await readFile(path.join(codexHome(), "auth.json"), "utf8");
  } catch {
    return null;
  }
  let parsed: { tokens?: { access_token?: unknown; account_id?: unknown } };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const accessToken = parsed.tokens?.access_token;
  if (typeof accessToken !== "string" || !accessToken) return null;
  const accountId = typeof parsed.tokens?.account_id === "string" ? parsed.tokens.account_id : null;
  return { accessToken, accountId, expiresAt: jwtExpiryMs(accessToken) };
}

function isFresh(token: StoredToken): boolean {
  return token.expiresAt === null || token.expiresAt > Date.now() + RENEW_BEFORE_EXPIRY_MS;
}

// One renewal at a time: several agents starting together must not each start the CLI.
let renewing: Promise<void> | null = null;

async function renewThroughCli(): Promise<void> {
  if (!renewing) {
    renewing = (async () => {
      const asked = await askCodex(true);
      if (!asked.found) throw new Error("Codex is not installed on this computer.");
    })().finally(() => {
      renewing = null;
    });
  }
  return renewing;
}

/** An access token from the CLI's sign-in, renewed by the CLI itself when it is about to expire. */
export async function codexCliAccessToken(): Promise<CodexCliToken> {
  if (!isLocalEdition()) return { ok: false, error: "The Codex sign-in on this computer is only used by a local edition." };
  const signedOut = "Codex on this computer is signed out. Run `codex login` in a terminal, then try again.";
  let token = await readStoredToken();
  if (!token) return { ok: false, error: signedOut };
  if (!isFresh(token)) {
    try {
      await renewThroughCli();
    } catch (err) {
      return { ok: false, error: `Codex could not renew its sign-in: ${err instanceof Error ? err.message : String(err)}` };
    }
    token = await readStoredToken();
    if (!token || !isFresh(token)) return { ok: false, error: signedOut };
  }
  return { ok: true, ...token };
}
