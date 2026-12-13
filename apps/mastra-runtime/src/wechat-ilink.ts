// WeChat ClawBot ("iLink") protocol client.
//
// ClawBot is WeChat's official way to connect a personal WeChat account to an
// AI agent (launched 2026-03-22): the person enables 微信 ClawBot in WeChat
// (我 → 设置 → 插件), scans a QR code we show, and a ClawBot chat appears in
// their WeChat that talks to the agent. No WeChat client runs here and nothing
// automates one — the agent computer speaks plain HTTPS to Tencent's iLink bot
// backend.
//
// Written against Tencent's own MIT-licensed reference implementation,
// `@tencent-weixin/openclaw-weixin` 2.4.10 (src/api, src/auth/login-qr.ts,
// src/cdn) — the protocol has no public spec beyond that code. What it does:
//
//   * QR login: `get_bot_qrcode` → show `qrcode_img_content` as a QR →
//     long-poll `get_qrcode_status` until `confirmed`, which yields the
//     account's `bot_token`, `ilink_bot_id` and the scanner's `ilink_user_id`.
//   * Inbound: long-poll `getupdates` with a cursor (`get_updates_buf`) the
//     server hands back each round; persist it so restarts neither drop nor
//     replay messages.
//   * Outbound: `sendmessage`, carrying the `context_token` of the message
//     being answered (replies only work while that token is live — WeChat
//     limits bots to answering within ~24 hours of the person's last message).
//   * Typing: `getconfig` hands out a per-user `typing_ticket` for
//     `sendtyping`.
//   * Media: files ride WeChat's CDN AES-128-ECB encrypted —
//     `getuploadurl` + encrypted POST for outbound, download + decrypt inbound.
//
// Pure functions over `fetch`; the adapter (wechat-adapter.ts) owns state.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const ILINK_BASE_URL = "https://ilinkai.weixin.qq.com";
export const ILINK_CDN_BASE_URL = "https://novac2c.cdn.weixin.qq.com/c2c";

/** Returned when the account's bot token is stale — the person must scan again. */
export const STALE_TOKEN_ERRCODE = -14;

// Header and base_info values the reference client sends. The app id is the
// fixed ClawBot app; the version pair names the protocol revision this client
// was written against (the server validates it), while `bot_agent` — the
// field Tencent documents for attribution — identifies us.
const ILINK_APP_ID = "bot";
const PROTOCOL_VERSION = "2.4.10";
const BOT_AGENT = "AgentOS/1.0";
// `bot_type` the reference channel registers its QR logins under.
const BOT_TYPE = "3";

const LONG_POLL_TIMEOUT_MS = 35_000;
const API_TIMEOUT_MS = 15_000;
const LIGHT_TIMEOUT_MS = 10_000;

export const MessageType = { USER: 1, BOT: 2 } as const;
export const MessageState = { FINISH: 2 } as const;
export const ItemType = { TEXT: 1, IMAGE: 2, VOICE: 3, FILE: 4, VIDEO: 5 } as const;
export const UploadMediaType = { IMAGE: 1, VIDEO: 2, FILE: 3 } as const;
export const TypingStatus = { TYPING: 1, CANCEL: 2 } as const;

export type IlinkAccount = { baseUrl: string; token: string };

export type CdnMedia = {
  encrypt_query_param?: string;
  aes_key?: string;
  encrypt_type?: number;
  full_url?: string;
};

export type IlinkItem = {
  type?: number;
  msg_id?: string;
  text_item?: { text?: string };
  image_item?: { media?: CdnMedia; aeskey?: string; mid_size?: number };
  /** encode_type: 1 pcm, 2 adpcm, 3 feature, 4 speex, 5 amr, 6 silk, 7 mp3, 8 ogg-speex. */
  voice_item?: { media?: CdnMedia; text?: string; playtime?: number; encode_type?: number; sample_rate?: number };
  file_item?: { media?: CdnMedia; file_name?: string; len?: string };
  video_item?: { media?: CdnMedia; play_length?: number };
  ref_msg?: { title?: string; message_item?: IlinkItem };
};

export type IlinkMessage = {
  message_id?: string;
  from_user_id?: string;
  to_user_id?: string;
  client_id?: string;
  create_time_ms?: number;
  group_id?: string;
  message_type?: number;
  message_state?: number;
  item_list?: IlinkItem[];
  context_token?: string;
};

export type GetUpdatesResponse = {
  ret?: number;
  errcode?: number;
  errmsg?: string;
  msgs?: IlinkMessage[];
  get_updates_buf?: string;
  longpolling_timeout_ms?: number;
};

export type LoginStatus = {
  status:
    | "wait"
    | "scaned"
    | "confirmed"
    | "expired"
    | "scaned_but_redirect"
    | "need_verifycode"
    | "verify_code_blocked"
    | "binded_redirect";
  bot_token?: string;
  ilink_bot_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
  redirect_host?: string;
};

/** iLink-App-ClientVersion: uint32 `major<<16 | minor<<8 | patch`. */
function clientVersion(version: string): number {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  return ((major & 0xff) << 16) | ((minor & 0xff) << 8) | (patch & 0xff);
}

function baseInfo(): { channel_version: string; bot_agent: string } {
  return { channel_version: PROTOCOL_VERSION, bot_agent: BOT_AGENT };
}

/** X-WECHAT-UIN: a random uint32, as a decimal string, base64-encoded. */
function randomUin(): string {
  return Buffer.from(String(randomBytes(4).readUInt32BE(0)), "utf8").toString("base64");
}

function headers(token?: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": randomUin(),
    "iLink-App-Id": ILINK_APP_ID,
    "iLink-App-ClientVersion": String(clientVersion(PROTOCOL_VERSION)),
    ...(token?.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
  };
}

function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * One HTTP call. A client-side timeout surfaces as an AbortError, which the
 * long-poll callers treat as "nothing yet" (the reference client does the
 * same); an external `signal` cancels in-flight polls on disconnect.
 */
async function call(input: {
  method: "GET" | "POST";
  baseUrl: string;
  endpoint: string;
  body?: unknown;
  token?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string> {
  const timeout = AbortSignal.timeout(input.timeoutMs);
  const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;
  const response = await fetch(new URL(input.endpoint, withSlash(input.baseUrl)), {
    method: input.method,
    headers: headers(input.token),
    ...(input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`WeChat ${input.endpoint.split("?")[0]} failed: HTTP ${response.status} ${text.slice(0, 200)}`);
  }
  return text;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

/**
 * JSON.parse that keeps 64-bit message ids exact: iLink sends `message_id` /
 * `msg_id` / `svr_id` as bare numbers past 2^53, which JSON.parse would
 * round. Those values are re-quoted as strings before parsing (the reference
 * client's `parseWeixinApiJson`). Exported for tests.
 */
export function parseIlinkJson<T>(raw: string): T {
  const quoted = raw.replace(
    /("(?:message_id|msg_id|svr_id)"\s*:\s*)(-?\d+)(?=\s*[,}\]])/g,
    (_match, key: string, digits: string) => `${key}"${digits}"`,
  );
  return JSON.parse(quoted) as T;
}

// --- QR login -----------------------------------------------------------------

/**
 * Start a login. `localTokens` are bot tokens this agent already holds, so a
 * re-scan by the same WeChat re-binds that account instead of minting another.
 */
export async function fetchLoginQr(localTokens: string[]): Promise<{ qrcode: string; qrUrl: string }> {
  const raw = await call({
    method: "POST",
    baseUrl: ILINK_BASE_URL,
    endpoint: `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(BOT_TYPE)}`,
    body: { local_token_list: localTokens },
    timeoutMs: API_TIMEOUT_MS,
  });
  const body = JSON.parse(raw) as { qrcode?: unknown; qrcode_img_content?: unknown };
  if (typeof body.qrcode !== "string" || typeof body.qrcode_img_content !== "string") {
    throw new Error("WeChat returned no login QR code");
  }
  return { qrcode: body.qrcode, qrUrl: body.qrcode_img_content };
}

/** Long-poll the scan state. Timeouts and gateway errors read as "still waiting". */
export async function pollLoginStatus(input: {
  baseUrl: string;
  qrcode: string;
  verifyCode?: string;
  signal?: AbortSignal;
}): Promise<LoginStatus> {
  let endpoint = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(input.qrcode)}`;
  if (input.verifyCode) endpoint += `&verify_code=${encodeURIComponent(input.verifyCode)}`;
  try {
    const raw = await call({
      method: "GET",
      baseUrl: input.baseUrl,
      endpoint,
      timeoutMs: LONG_POLL_TIMEOUT_MS,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    return JSON.parse(raw) as LoginStatus;
  } catch (err) {
    if (input.signal?.aborted) throw err;
    return { status: "wait" };
  }
}

// --- Messages ---------------------------------------------------------------------

/** Long-poll for new messages. A client-side timeout returns an empty batch. */
export async function getUpdates(
  account: IlinkAccount,
  cursor: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<GetUpdatesResponse> {
  try {
    const raw = await call({
      method: "POST",
      baseUrl: account.baseUrl,
      endpoint: "ilink/bot/getupdates",
      body: { get_updates_buf: cursor, base_info: baseInfo() },
      token: account.token,
      timeoutMs: options.timeoutMs ?? LONG_POLL_TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return parseIlinkJson<GetUpdatesResponse>(raw);
  } catch (err) {
    if (isAbort(err) && !options.signal?.aborted) return { ret: 0, msgs: [], get_updates_buf: cursor };
    throw err;
  }
}

export async function sendMessage(
  account: IlinkAccount,
  input: { to: string; contextToken: string; items: IlinkItem[] },
): Promise<string | null> {
  const raw = await call({
    method: "POST",
    baseUrl: account.baseUrl,
    endpoint: "ilink/bot/sendmessage",
    body: {
      msg: {
        from_user_id: "",
        to_user_id: input.to,
        client_id: `agent-os:${Date.now()}-${randomBytes(4).toString("hex")}`,
        message_type: MessageType.BOT,
        message_state: MessageState.FINISH,
        item_list: input.items,
        context_token: input.contextToken,
      },
      base_info: baseInfo(),
    },
    token: account.token,
    timeoutMs: API_TIMEOUT_MS,
  });
  const body = parseIlinkJson<{ ret?: number; errmsg?: string; message_id?: string }>(raw);
  if (body.ret && body.ret !== 0) {
    throw new Error(`WeChat sendmessage ret=${body.ret}${body.errmsg ? ` ${body.errmsg}` : ""}`);
  }
  return body.message_id ?? null;
}

export async function getTypingTicket(
  account: IlinkAccount,
  userId: string,
  contextToken: string | undefined,
): Promise<string | null> {
  const raw = await call({
    method: "POST",
    baseUrl: account.baseUrl,
    endpoint: "ilink/bot/getconfig",
    body: { ilink_user_id: userId, context_token: contextToken, base_info: baseInfo() },
    token: account.token,
    timeoutMs: LIGHT_TIMEOUT_MS,
  });
  const body = JSON.parse(raw) as { ret?: number; typing_ticket?: string };
  return body.ret === 0 && body.typing_ticket ? body.typing_ticket : null;
}

export async function sendTyping(
  account: IlinkAccount,
  input: { userId: string; ticket: string; status: number },
): Promise<void> {
  await call({
    method: "POST",
    baseUrl: account.baseUrl,
    endpoint: "ilink/bot/sendtyping",
    body: {
      ilink_user_id: input.userId,
      typing_ticket: input.ticket,
      status: input.status,
      base_info: baseInfo(),
    },
    token: account.token,
    timeoutMs: LIGHT_TIMEOUT_MS,
  });
}

/** Session lifecycle notices the reference client sends on start / stop. */
export async function notifySession(account: IlinkAccount, event: "start" | "stop"): Promise<void> {
  await call({
    method: "POST",
    baseUrl: account.baseUrl,
    endpoint: event === "start" ? "ilink/bot/msg/notifystart" : "ilink/bot/msg/notifystop",
    body: { base_info: baseInfo() },
    token: account.token,
    timeoutMs: LIGHT_TIMEOUT_MS,
  });
}

// --- Media (CDN, AES-128-ECB) ----------------------------------------------------

export function encryptAesEcb(plaintext: Buffer, key: Buffer): Buffer {
  const cipher = createCipheriv("aes-128-ecb", key, null);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

export function decryptAesEcb(ciphertext: Buffer, key: Buffer): Buffer {
  const decipher = createDecipheriv("aes-128-ecb", key, null);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Media keys arrive base64-encoded, wrapping either the 16 raw key bytes or
 * the key's 32-char hex spelling — both occur. Exported for tests.
 */
export function parseAesKey(base64: string): Buffer {
  const decoded = Buffer.from(base64, "base64");
  if (decoded.length === 16) return decoded;
  const ascii = decoded.toString("ascii");
  if (decoded.length === 32 && /^[0-9a-fA-F]{32}$/.test(ascii)) return Buffer.from(ascii, "hex");
  throw new Error(`unusable WeChat media key (${decoded.length} bytes)`);
}

/**
 * Download one inbound media item and decrypt it. Images may carry their key
 * as hex on the item itself (`image_item.aeskey`); everything else carries it
 * on the media reference. A missing key means the CDN copy is plaintext.
 */
export async function downloadMedia(
  media: CdnMedia,
  options: { hexKey?: string; maxBytes: number },
): Promise<Buffer> {
  const url =
    media.full_url ??
    (media.encrypt_query_param
      ? `${ILINK_CDN_BASE_URL}/download?encrypted_query_param=${encodeURIComponent(media.encrypt_query_param)}`
      : null);
  if (!url) throw new Error("WeChat media has no download reference");
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`WeChat media download failed (HTTP ${response.status})`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > options.maxBytes) throw new Error("WeChat media exceeds the size cap");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > options.maxBytes) throw new Error("WeChat media exceeds the size cap");
  const keyBase64 = options.hexKey ? Buffer.from(options.hexKey, "hex").toString("base64") : media.aes_key;
  return keyBase64 ? decryptAesEcb(bytes, parseAesKey(keyBase64)) : bytes;
}

/**
 * Encrypt and upload one outbound file, returning the media reference a
 * message item points at. The key travels as base64 of its hex spelling,
 * exactly as the reference client sends it.
 */
export async function uploadMedia(
  account: IlinkAccount,
  input: { bytes: Buffer; toUserId: string; mediaType: number },
): Promise<{ media: CdnMedia; cipherSize: number; rawSize: number }> {
  const key = randomBytes(16);
  const filekey = randomBytes(16).toString("hex");
  const rawSize = input.bytes.length;
  const cipherSize = Math.ceil((rawSize + 1) / 16) * 16;
  const raw = await call({
    method: "POST",
    baseUrl: account.baseUrl,
    endpoint: "ilink/bot/getuploadurl",
    body: {
      filekey,
      media_type: input.mediaType,
      to_user_id: input.toUserId,
      rawsize: rawSize,
      rawfilemd5: createHash("md5").update(input.bytes).digest("hex"),
      filesize: cipherSize,
      no_need_thumb: true,
      aeskey: key.toString("hex"),
      base_info: baseInfo(),
    },
    token: account.token,
    timeoutMs: API_TIMEOUT_MS,
  });
  const target = JSON.parse(raw) as { upload_param?: string; upload_full_url?: string };
  const uploadUrl =
    target.upload_full_url?.trim() ||
    (target.upload_param
      ? `${ILINK_CDN_BASE_URL}/upload?encrypted_query_param=${encodeURIComponent(target.upload_param)}&filekey=${encodeURIComponent(filekey)}`
      : null);
  if (!uploadUrl) throw new Error("WeChat returned no media upload URL");

  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: new Uint8Array(encryptAesEcb(input.bytes, key)),
    signal: AbortSignal.timeout(120_000),
  });
  const downloadParam = response.headers.get("x-encrypted-param");
  if (response.status !== 200 || !downloadParam) {
    const detail = response.headers.get("x-error-message") ?? `HTTP ${response.status}`;
    throw new Error(`WeChat media upload failed: ${detail}`);
  }
  return {
    media: {
      encrypt_query_param: downloadParam,
      aes_key: Buffer.from(key.toString("hex"), "utf8").toString("base64"),
      encrypt_type: 1,
    },
    cipherSize,
    rawSize,
  };
}
