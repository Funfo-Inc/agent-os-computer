// WeChat (ClawBot) connect flow: QR login, Lark-shaped.
//
// The member presses Connect, the runtime asks iLink for a login QR and hands
// its URL to the control plane (shown in the card via QrCard), then polls the
// scan in the background. The control plane reads progress through
// `getWechatRegistration` (GET /admin/channels/wechat/register), the same
// poll-the-handshake contract as Lark's scan-to-create (lark-register.ts).
//
// States the person can meet, mapped from iLink's (wechat-ilink.ts):
//   awaiting_scan → scanned → completed
//   needs_code    — WeChat shows a number on the phone that must be typed
//                   into the card (`submitWechatVerifyCode`); a wrong number
//                   comes back as needs_code again with `codeRejected`.
//   expired / verify_code_blocked → a fresh QR, up to three times, then error.
//   scaned_but_redirect → keep polling on the data center iLink names.
//
// On `confirmed`: persist the account (bot token, account id, the scanner's
// WeChat user id — the only sender the adapter will answer — and the base URL
// iLink assigned), then flip the channel flag. Order matters, as everywhere:
// secrets (→ process.env) BEFORE `setAgentChannel` triggers `reloadAgents`.

import { rm } from "node:fs/promises";

import { setAgentChannel, type RuntimeState } from "./agents.js";
import { runtimeRoot } from "./config.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";
import { wechatSecretKeys, wechatStateFile } from "./wechat-adapter.js";
import {
  fetchLoginQr,
  ILINK_BASE_URL,
  notifySession,
  pollLoginStatus,
  type LoginStatus,
} from "./wechat-ilink.js";

const LOGIN_DEADLINE_MS = 8 * 60_000;
const QR_LIFETIME_MS = 5 * 60_000;
const MAX_QR_REFRESHES = 3;
/** How long a finished handshake stays readable for the control plane's poll. */
const FINISHED_TTL_MS = 10 * 60_000;

export type WechatRegistrationStatus =
  | "awaiting_scan"
  | "scanned"
  | "needs_code"
  | "completed"
  | "error";

export type WechatRegistration = {
  agentSlug: string;
  status: WechatRegistrationStatus;
  /** Encode as a QR: WeChat's login link. Present while a scan is possible. */
  qrUrl?: string;
  /** Seconds the current QR stays valid, from when it was issued. */
  expireIn?: number;
  /** The last number typed was wrong (status needs_code). */
  codeRejected?: boolean;
  error?: string;
};

type LiveLogin = {
  registration: WechatRegistration;
  controller: AbortController;
  pendingCode: string | null;
  finishedAt: number | null;
};

const logins = new Map<string, LiveLogin>();

function purgeFinished(): void {
  const now = Date.now();
  for (const [slug, login] of logins) {
    if (login.finishedAt !== null && now - login.finishedAt > FINISHED_TTL_MS) logins.delete(slug);
  }
}

export function getWechatRegistration(agentSlug: string): WechatRegistration | null {
  purgeFinished();
  return logins.get(agentSlug)?.registration ?? null;
}

/** Abandon an in-flight handshake (Cancel, disconnect). */
export function cancelWechatLogin(agentSlug: string): void {
  logins.get(agentSlug)?.controller.abort();
  logins.delete(agentSlug);
}

/** Hand the number WeChat shows on the phone to the live handshake. */
export function submitWechatVerifyCode(agentSlug: string, code: string): boolean {
  const login = logins.get(agentSlug);
  if (!login || login.registration.status !== "needs_code") return false;
  login.pendingCode = code;
  login.registration = { ...login.registration, codeRejected: false };
  return true;
}

function finish(login: LiveLogin, patch: Partial<WechatRegistration>): void {
  const { qrUrl: _qr, expireIn: _exp, ...rest } = login.registration;
  login.registration = { ...rest, ...patch } as WechatRegistration;
  login.finishedAt = Date.now();
}

/**
 * Start (or restart) a login for `agentSlug` and return the first QR. The
 * scan is then followed in the background.
 */
export async function startWechatLogin(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
): Promise<WechatRegistration> {
  logins.get(agentSlug)?.controller.abort();
  const keys = wechatSecretKeys(agentSlug);
  const current = process.env[keys.botToken];
  // A token we already hold lets the same WeChat re-bind its existing account.
  const qr = await fetchLoginQr(current ? [current] : []);
  const login: LiveLogin = {
    registration: {
      agentSlug,
      status: "awaiting_scan",
      qrUrl: qr.qrUrl,
      expireIn: QR_LIFETIME_MS / 1000,
    },
    controller: new AbortController(),
    pendingCode: null,
    finishedAt: null,
  };
  logins.set(agentSlug, login);
  void followScan(deps, agentSlug, login, qr.qrcode).catch((err) => {
    finish(login, { status: "error", error: err instanceof Error ? err.message : String(err) });
  });
  return login.registration;
}

async function followScan(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
  login: LiveLogin,
  firstQrcode: string,
): Promise<void> {
  const signal = login.controller.signal;
  const deadline = Date.now() + LOGIN_DEADLINE_MS;
  let qrcode = firstQrcode;
  let baseUrl = ILINK_BASE_URL;
  let refreshes = 1;

  const refreshQr = async (reason: string): Promise<boolean> => {
    refreshes += 1;
    if (refreshes > MAX_QR_REFRESHES) {
      finish(login, { status: "error", error: reason });
      return false;
    }
    const keys = wechatSecretKeys(agentSlug);
    const current = process.env[keys.botToken];
    const next = await fetchLoginQr(current ? [current] : []);
    qrcode = next.qrcode;
    login.pendingCode = null;
    login.registration = {
      agentSlug,
      status: "awaiting_scan",
      qrUrl: next.qrUrl,
      expireIn: QR_LIFETIME_MS / 1000,
    };
    return true;
  };

  while (!signal.aborted && Date.now() < deadline) {
    // Waiting on the person to type the phone's number: nothing to ask iLink.
    if (login.registration.status === "needs_code" && !login.pendingCode) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      continue;
    }
    const sentCode = login.pendingCode;
    const status: LoginStatus = await pollLoginStatus({
      baseUrl,
      qrcode,
      ...(sentCode ? { verifyCode: sentCode } : {}),
      signal,
    }).catch((err) => {
      if (signal.aborted) return { status: "wait" as const };
      throw err;
    });
    if (signal.aborted) return;

    switch (status.status) {
      case "wait":
        break;
      case "scaned":
        login.pendingCode = null;
        login.registration = { ...login.registration, status: "scanned", codeRejected: false };
        break;
      case "need_verifycode":
        login.pendingCode = null;
        login.registration = {
          ...login.registration,
          status: "needs_code",
          // Asked again right after we sent one: that number was wrong.
          codeRejected: Boolean(sentCode),
        };
        break;
      case "scaned_but_redirect":
        if (status.redirect_host) baseUrl = `https://${status.redirect_host}`;
        break;
      case "expired":
        if (!(await refreshQr("The QR code expired several times. Press Connect to try again."))) return;
        break;
      case "verify_code_blocked":
        if (!(await refreshQr("Too many wrong numbers. Wait a moment, then press Connect to try again."))) return;
        break;
      case "binded_redirect": {
        // This WeChat's ClawBot is already bound to the token we hold.
        const keys = wechatSecretKeys(agentSlug);
        if (process.env[keys.botToken]) {
          await setAgentChannel(deps.state, agentSlug, { wechat: { enabled: true } });
          finish(login, { status: "completed" });
        } else {
          finish(login, {
            status: "error",
            error: "This WeChat is already connected to another agent. Disconnect it there first.",
          });
        }
        return;
      }
      case "confirmed": {
        if (!status.bot_token || !status.ilink_bot_id || !status.ilink_user_id) {
          finish(login, { status: "error", error: "WeChat confirmed the scan but returned no account." });
          return;
        }
        await saveAccount(deps, agentSlug, {
          botToken: status.bot_token,
          botId: status.ilink_bot_id,
          ownerId: status.ilink_user_id,
          baseUrl: status.baseurl || baseUrl,
        });
        finish(login, { status: "completed" });
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!signal.aborted) {
    finish(login, { status: "error", error: "The QR code wasn't scanned in time. Press Connect to try again." });
  }
}

async function saveAccount(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
  account: { botToken: string; botId: string; ownerId: string; baseUrl: string },
): Promise<void> {
  const keys = wechatSecretKeys(agentSlug);
  // A different account's cursor would skip or replay its messages. Retire
  // the live adapter first (that reload aborts its poll): an in-flight
  // long-poll would otherwise write the old cursor back after the file is
  // removed, and poll the new token with it once the secrets land below.
  if (process.env[keys.botId] && process.env[keys.botId] !== account.botId) {
    await setAgentChannel(deps.state, agentSlug, { wechat: { enabled: false } });
    await rm(wechatStateFile(runtimeRoot(), agentSlug), { force: true });
  }
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "wechat",
    patch: {
      [keys.botToken]: account.botToken,
      [keys.botId]: account.botId,
      [keys.ownerId]: account.ownerId,
      [keys.baseUrl]: account.baseUrl,
    },
    source: "wechat-register",
  });
  await setAgentChannel(deps.state, agentSlug, { wechat: { enabled: true } });
}

/**
 * Disconnect: stop any handshake, tell iLink the session ends, disable the
 * channel (the reload retires the adapter, whose disconnect cancels its
 * poll), and forget the account — reconnecting is a fresh scan, and an
 * unused bot token should not linger.
 */
export async function disconnectWechatChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
): Promise<void> {
  cancelWechatLogin(agentSlug);
  const keys = wechatSecretKeys(agentSlug);
  const token = process.env[keys.botToken];
  if (token) {
    await notifySession({ token, baseUrl: process.env[keys.baseUrl] || ILINK_BASE_URL }, "stop").catch(
      () => undefined,
    );
  }
  await setAgentChannel(deps.state, agentSlug, { wechat: { enabled: false } });
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "wechat",
    patch: { [keys.botToken]: null, [keys.botId]: null, [keys.ownerId]: null, [keys.baseUrl]: null },
    source: "wechat-disconnect",
  });
  await rm(wechatStateFile(runtimeRoot(), agentSlug), { force: true });
}
