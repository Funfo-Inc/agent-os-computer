// Connect / disconnect an agent's phone line.
//
// Mirrors line-register.ts in shape: the control plane posts the operator's
// pasted Twilio credentials, we validate them against Twilio, point the number's
// voice webhook at this runtime, and persist the credentials as per-agent
// runtime secrets. The control plane only mirrors the result for the UI.
//
// Validating here rather than in the control plane is deliberate: the runtime is
// where the credentials live, so a "connected" state always means the runtime
// itself proved it could use them.

import { loadEnv } from "../config.js";
import {
  agentScopedSecretKey,
  loadRuntimeSecretStore,
  patchRuntimeSecrets,
} from "../secrets.js";
import { decodeTransferTargets, type TransferTarget } from "./transfer-targets.js";

const TWILIO_API = "https://api.twilio.com/2010-04-01";

export type VoiceRegisterInput = {
  agentSlug: string;
  accountSid: string;
  authToken: string;
  /** E.164, e.g. +15551234567. */
  phoneNumber: string;
  /** Where Twilio should POST the inbound-call webhook. */
  webhookUrl: string;
};

export type VoiceRegisterResult = {
  phoneNumber: string;
  friendlyName: string | null;
  accountSid: string;
  webhookUrl: string;
  webhookSet: boolean;
};

export class VoiceRegisterError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function basicAuth(accountSid: string, authToken: string): string {
  return `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`;
}

/**
 * Look the number up on the account that claims to own it. This is the
 * credential check and the ownership check in one call: bad credentials 401,
 * and a number the account does not own simply is not in the result.
 */
async function findIncomingNumber(
  input: VoiceRegisterInput,
): Promise<{ sid: string; friendlyName: string | null }> {
  const url = `${TWILIO_API}/Accounts/${encodeURIComponent(input.accountSid)}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(input.phoneNumber)}`;
  const response = await fetch(url, {
    headers: { Authorization: basicAuth(input.accountSid, input.authToken) },
  });
  if (response.status === 401) {
    throw new VoiceRegisterError("Twilio rejected the Account SID / Auth Token pair.", 422);
  }
  if (!response.ok) {
    throw new VoiceRegisterError(
      `Twilio lookup failed (HTTP ${response.status}).`,
      response.status === 404 ? 422 : 502,
    );
  }
  const body = (await response.json().catch(() => null)) as {
    incoming_phone_numbers?: Array<{ sid?: string; friendly_name?: string }>;
  } | null;
  const match = body?.incoming_phone_numbers?.[0];
  if (!match?.sid) {
    throw new VoiceRegisterError(
      `${input.phoneNumber} is not a number on this Twilio account.`,
      422,
    );
  }
  return { sid: match.sid, friendlyName: match.friendly_name ?? null };
}

/**
 * Point the number at our TwiML endpoint. Without this the number keeps
 * whatever behaviour it had and the agent never hears a call — so a failure
 * here fails the whole connect rather than reporting a half-connected state.
 */
async function setVoiceWebhook(input: VoiceRegisterInput, numberSid: string): Promise<void> {
  const url = `${TWILIO_API}/Accounts/${encodeURIComponent(input.accountSid)}/IncomingPhoneNumbers/${encodeURIComponent(numberSid)}.json`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: basicAuth(input.accountSid, input.authToken),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ VoiceUrl: input.webhookUrl, VoiceMethod: "POST" }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new VoiceRegisterError(
      `Twilio refused to set the voice webhook (HTTP ${response.status}): ${text.slice(0, 200)}`,
      502,
    );
  }
}

export async function registerVoiceChannel(
  input: VoiceRegisterInput,
): Promise<VoiceRegisterResult> {
  if (!input.accountSid || !input.authToken || !input.phoneNumber) {
    throw new VoiceRegisterError("accountSid, authToken and phoneNumber are required", 400);
  }
  if (!/^\+[1-9]\d{6,14}$/.test(input.phoneNumber)) {
    throw new VoiceRegisterError(
      `phoneNumber must be E.164, e.g. +15551234567 (got ${input.phoneNumber})`,
      400,
    );
  }

  const number = await findIncomingNumber(input);
  await setVoiceWebhook(input, number.sid);

  await patchVoiceSecrets(input.agentSlug, {
    TWILIO_AUTH_TOKEN: input.authToken,
    TWILIO_ACCOUNT_SID: input.accountSid,
    TWILIO_PHONE_NUMBER: input.phoneNumber,
    TWILIO_VOICE_WEBHOOK_URL: input.webhookUrl,
  });

  return {
    phoneNumber: input.phoneNumber,
    friendlyName: number.friendlyName,
    accountSid: input.accountSid,
    webhookUrl: input.webhookUrl,
    webhookSet: true,
  };
}

/**
 * Drop the credentials. The number's webhook is deliberately NOT cleared —
 * we may no longer hold working credentials by the time this runs, and leaving
 * a number pointed at a runtime that now 404s is a better failure than throwing
 * here and refusing to disconnect at all. The operator repoints it in Twilio.
 */
export async function disconnectVoiceChannel(agentSlug: string): Promise<void> {
  await patchVoiceSecrets(agentSlug, {
    TWILIO_AUTH_TOKEN: null,
    TWILIO_ACCOUNT_SID: null,
    TWILIO_PHONE_NUMBER: null,
    TWILIO_VOICE_WEBHOOK_URL: null,
  });
}

/**
 * Which realtime voice this agent speaks with, on phone AND browser calls.
 *
 * Not a credential — it lives in the voice secret namespace because that store
 * already gives us exactly what a per-agent channel setting needs: agent-scoped
 * keys, a live process.env mirror (a changed voice applies on the very next
 * call, no restart), and survival across image updates. `TWILIO_VOICE_WEBHOOK_URL`
 * set the precedent. Unset means DEFAULT_REALTIME_VOICE.
 *
 * Deliberately NOT cleared by `disconnectVoiceChannel`: the preference also
 * governs the browser lane, which exists whether or not a number is connected.
 */
const VOICE_PREFERENCE_KEY = "VOICE_REALTIME_VOICE";

export async function setVoicePreference(agentSlug: string, voice: string | null): Promise<void> {
  await patchVoiceSecrets(agentSlug, { [VOICE_PREFERENCE_KEY]: voice });
}

/** Reads the env mirror, so this is synchronous and safe on the call path. */
export function readVoicePreference(agentSlug: string): string | undefined {
  const value = process.env[agentScopedSecretKey(VOICE_PREFERENCE_KEY, agentSlug)]?.trim();
  return value || undefined;
}

/**
 * Which realtime MODEL this agent's calls run on — same store, same
 * per-agent scoping, same lifecycle as the voice preference above (survives
 * disconnect, governs both lanes). Unset means DEFAULT_REALTIME_MODEL.
 */
const MODEL_PREFERENCE_KEY = "VOICE_REALTIME_MODEL";

export async function setVoiceModelPreference(
  agentSlug: string,
  model: string | null,
): Promise<void> {
  await patchVoiceSecrets(agentSlug, { [MODEL_PREFERENCE_KEY]: model });
}

/** Reads the env mirror, so this is synchronous and safe on the call path. */
export function readVoiceModelPreference(agentSlug: string): string | undefined {
  const value = process.env[agentScopedSecretKey(MODEL_PREFERENCE_KEY, agentSlug)]?.trim();
  return value || undefined;
}

/**
 * Who a phone call may be transferred to (transfer-targets.ts) — an
 * owner-only list, same store and lifecycle as the preferences above. Stored
 * as JSON; an empty list clears the key, which turns `transfer_call` off.
 */
const TRANSFER_TARGETS_KEY = "VOICE_TRANSFER_TARGETS";

export async function setTransferTargets(
  agentSlug: string,
  targets: TransferTarget[],
): Promise<void> {
  await patchVoiceSecrets(agentSlug, {
    [TRANSFER_TARGETS_KEY]: targets.length > 0 ? JSON.stringify(targets) : null,
  });
}

/** Reads the env mirror, so this is synchronous and safe on the call path. */
export function readTransferTargets(agentSlug: string): TransferTarget[] {
  return decodeTransferTargets(process.env[agentScopedSecretKey(TRANSFER_TARGETS_KEY, agentSlug)]);
}

/**
 * Write the three per-agent Twilio keys. Scoping goes through
 * `agentScopedSecretKey` so the suffix rule stays identical to every other
 * per-agent credential — a divergent rule here would write keys the reader
 * never finds.
 */
async function patchVoiceSecrets(
  agentSlug: string,
  values: Record<string, string | null>,
): Promise<void> {
  const env = loadEnv();
  const store = await loadRuntimeSecretStore(env);
  const patch: Record<string, string | null> = {};
  for (const [base, value] of Object.entries(values)) {
    patch[agentScopedSecretKey(base, agentSlug)] = value;
  }
  await patchRuntimeSecrets({ env, store, namespace: "voice", patch, source: "voice-register" });
}
