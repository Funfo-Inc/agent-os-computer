// iMessage (Photon) channel registration flow.
//
// BYO Photon project, LINE-shaped (line-register.ts): the operator pastes the
// project ID and secret from app.photon.codes. Registration is SYNCHRONOUS —
// validate the pair and read the project's line setup, register this agent's
// webhook URL for the project's inbound messages, persist the creds, flip the
// agent's channel flag — no poll-able state machine.
//
// Nothing is left for the operator to paste back: Photon's webhooks are
// API-managed, so the connect registers the endpoint itself. The signing
// secret is revealed only at creation, so every connect registers afresh (and
// deletes the webhook it replaces).
//
// One Photon project per agent: a project's webhooks each receive EVERY
// inbound message, so two agents on one project would both answer.
//
// Order matters, same reasoning as Lark/LINE: creds go into the secret store
// (→ process.env) BEFORE `setAgentChannel` triggers `reloadAgents`, so the
// channels resolver (channels.ts) sees them when it rebuilds the agent.

import { setAgentChannel, type RuntimeState } from "./agents.js";
import type { ChannelDmPolicy } from "./channel-pairing.js";
import {
  deletePhotonWebhook,
  fetchPhotonLineInfo,
  imessageSecretKeys,
  PhotonContactError,
  registerPhotonContact,
  registerPhotonWebhook,
  smsLink,
  type PhotonCredentials,
  type PhotonLineType,
} from "./imessage-adapter.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";
import { nextVisitorCommands } from "./visitor-turn.js";

export { PhotonContactError, PhotonCredentialError } from "./imessage-adapter.js";

export type ImessageRegisterResult = {
  lineType: PhotonLineType;
  /** The dedicated number people text; null on a shared pool (numbers are per person). */
  phoneNumber: string | null;
  webhookUrl: string;
};

/**
 * Best-effort removal of a webhook this agent no longer uses. A leftover
 * webhook would keep POSTing to a route that 404s (or, after a re-connect,
 * sign with a secret we no longer hold) — noisy but harmless, so a failure
 * only logs.
 */
async function dropWebhook(
  credentials: Array<PhotonCredentials | null>,
  webhookId: string | undefined,
  agentSlug: string,
): Promise<void> {
  if (!webhookId) return;
  const seen = new Set<string>();
  for (const creds of credentials) {
    if (!creds?.projectId || !creds.projectSecret) continue;
    const key = `${creds.projectId}:${creds.projectSecret}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      await deletePhotonWebhook(creds, webhookId);
      return;
    } catch {
      // Try the next pair (the old one, when the operator switched projects).
    }
  }
  console.warn(`[imessage-register] could not delete Photon webhook ${webhookId} for agent ${agentSlug}`);
}

function storedCredentials(agentSlug: string): PhotonCredentials | null {
  const keys = imessageSecretKeys(agentSlug);
  const projectId = process.env[keys.projectId];
  const projectSecret = process.env[keys.projectSecret];
  return projectId && projectSecret ? { projectId, projectSecret } : null;
}

export async function registerImessageChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: {
    agentSlug: string;
    projectId: string;
    projectSecret: string;
    webhookUrl: string;
    dmPolicy: ChannelDmPolicy;
  },
): Promise<ImessageRegisterResult> {
  const credentials: PhotonCredentials = {
    projectId: input.projectId.trim(),
    projectSecret: input.projectSecret.trim(),
  };
  // Validate BEFORE persisting anything — a typo'd paste should fail the
  // connect POST (PhotonCredentialError → 422), not wedge the agent.
  const line = await fetchPhotonLineInfo(credentials);

  const keys = imessageSecretKeys(input.agentSlug);
  const previous = storedCredentials(input.agentSlug);
  const previousWebhook = process.env[keys.webhookId];

  // Same project, same URL: retire the old registration first — Photon
  // refuses a URL that is already registered on the project.
  if (previousWebhook && previous?.projectId === credentials.projectId) {
    await dropWebhook([credentials, previous], previousWebhook, input.agentSlug);
  }
  const webhook = await registerPhotonWebhook(credentials, input.webhookUrl);
  const phoneNumber = line.phoneNumbers[0] ?? null;

  try {
    await patchRuntimeSecrets({
      env: deps.state.env,
      store: deps.store,
      namespace: "imessage",
      patch: {
        [keys.projectId]: credentials.projectId,
        [keys.projectSecret]: credentials.projectSecret,
        [keys.webhookSecret]: webhook.signingSecret,
        [keys.webhookId]: webhook.id,
        [keys.lineType]: line.type,
        [keys.phoneNumber]: phoneNumber,
      },
      source: "imessage-register",
    });
    // `enabled` and `dmPolicy` always travel together because the patch
    // REPLACES the whole `imessage` object.
    await setAgentChannel(deps.state, input.agentSlug, {
      imessage: { enabled: true, dmPolicy: input.dmPolicy },
    });
  } catch (err) {
    // Nothing references the new webhook yet — don't leave it orphaned.
    await dropWebhook([credentials], webhook.id, input.agentSlug);
    throw err;
  }

  // Switched projects: the old project's webhook still points here.
  if (previousWebhook && previous?.projectId !== credentials.projectId) {
    await dropWebhook([previous], previousWebhook, input.agentSlug);
  }

  return { lineType: line.type, phoneNumber, webhookUrl: input.webhookUrl };
}

/**
 * Disable the iMessage channel and delete its webhook, so Photon stops waking
 * the agent computer for a channel nobody listens on. The project pair stays
 * in the secret store (LINE precedent); the signing secret goes with its
 * webhook.
 */
export async function disconnectImessageChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
): Promise<void> {
  const keys = imessageSecretKeys(agentSlug);
  await dropWebhook([storedCredentials(agentSlug)], process.env[keys.webhookId], agentSlug);
  await setAgentChannel(deps.state, agentSlug, { imessage: { enabled: false } });
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "imessage",
    patch: { [keys.webhookSecret]: null, [keys.webhookId]: null },
    source: "imessage-disconnect",
  });
}

/**
 * Change who can text an already-connected channel, and whether a visitor's
 * turn there may run commands (visitor-turn.ts). Returns what
 * `visitorCommands` ended up as.
 */
export async function updateImessageDmPolicy(
  state: RuntimeState,
  agentSlug: string,
  dmPolicy: ChannelDmPolicy,
  visitorCommands?: boolean,
): Promise<boolean> {
  let commands = false;
  await setAgentChannel(state, agentSlug, (current) => {
    commands = nextVisitorCommands(current.imessage, dmPolicy, visitorCommands);
    return { imessage: { enabled: true, dmPolicy, ...(commands ? { visitorCommands: true } : {}) } };
  });
  return commands;
}

export type ImessageContactResult = {
  phoneNumber: string;
  /** The number this person texts to reach the agent. */
  textNumber: string;
  lineType: PhotonLineType;
  /** Opens Messages on `textNumber`, with `message` typed in when given. */
  smsUrl: string;
};

/**
 * Let a person reach the agent over iMessage. On a shared pool Photon only
 * delivers messages from people the project registered, each on their own
 * assigned number — this registers them (idempotent per number) and returns
 * it. On a dedicated line everyone texts the line's number.
 */
export async function registerImessageContact(
  agentSlug: string,
  input: { phoneNumber: string; firstName?: string | null; lastName?: string | null; message?: string | null },
): Promise<ImessageContactResult> {
  const keys = imessageSecretKeys(agentSlug);
  const credentials = storedCredentials(agentSlug);
  if (!credentials || !process.env[keys.webhookId]) {
    throw new PhotonContactError("not_connected", "iMessage isn't connected for this agent.");
  }
  const lineType: PhotonLineType = process.env[keys.lineType] === "dedicated" ? "dedicated" : "shared";
  const contact = await registerPhotonContact(
    credentials,
    { type: lineType, phoneNumber: process.env[keys.phoneNumber] || null },
    input,
  );
  return {
    phoneNumber: contact.phoneNumber,
    textNumber: contact.textNumber,
    lineType,
    smsUrl: smsLink(contact.textNumber, input.message),
  };
}
