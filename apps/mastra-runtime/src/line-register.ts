// LINE channel registration flow.
//
// Unlike Lark's scan-to-create QR handshake (lark-register.ts), LINE has no
// app-mint API: the operator creates a Messaging API channel in the LINE
// Developers Console themselves and pastes the Channel Secret + Channel
// Access Token. Registration is therefore SYNCHRONOUS — validate the token,
// persist the creds, point the LINE channel's webhook at this runtime, flip
// the agent's channel flag — and needs no poll-able state machine.
//
// Order matters, same reasoning as Lark: creds go into the secret store
// (→ process.env) BEFORE `setAgentChannel` triggers `reloadAgents`, so the
// channels resolver (channels.ts) sees them when it rebuilds the agent.

import { setAgentChannel, type RuntimeState } from "./agents.js";
import {
  fetchLineBotInfo,
  lineSecretKeys,
  setLineWebhookEndpoint,
  type LineBotInfo,
} from "./line-adapter.js";
import type { LineDmPolicy } from "./line-pairing.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";
import { nextVisitorCommands } from "./visitor-turn.js";

export type LineRegisterResult = {
  bot: LineBotInfo;
  webhookUrl: string;
  /**
   * Whether the webhook endpoint was set on the LINE channel via API. When
   * false the operator must paste `webhookUrl` into the console manually
   * (the connect UI shows the instruction either way — enabling webhook use
   * and redelivery are always manual console switches).
   */
  webhookSet: boolean;
};

export async function registerLineChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: {
    agentSlug: string;
    channelSecret: string;
    channelAccessToken: string;
    webhookUrl: string;
    dmPolicy: LineDmPolicy;
  },
): Promise<LineRegisterResult> {
  // Validate the token BEFORE persisting anything — a typo'd paste should
  // fail the connect POST, not wedge the agent with dead creds.
  const bot = await fetchLineBotInfo(input.channelAccessToken);

  const keys = lineSecretKeys(input.agentSlug);
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "line",
    patch: {
      [keys.channelSecret]: input.channelSecret,
      [keys.accessToken]: input.channelAccessToken,
    },
    source: "line-register",
  });

  // Best-effort: the endpoint API saves the operator a console round trip,
  // but a failure (e.g. a permission-restricted token) shouldn't fail the
  // connect — the UI falls back to "paste this URL" instructions.
  let webhookSet = true;
  try {
    await setLineWebhookEndpoint(input.channelAccessToken, input.webhookUrl);
  } catch (err) {
    webhookSet = false;
    console.warn(
      `[line-register] could not set webhook endpoint for agent ${input.agentSlug}:`,
      err instanceof Error ? err.message : err,
    );
  }

  // Flip the channel flag — setAgentChannel merges at the platform key and
  // reloads agents, which builds the LINE adapter. `enabled` and `dmPolicy`
  // always travel together because the patch REPLACES the whole `line` object.
  await setAgentChannel(deps.state, input.agentSlug, {
    line: { enabled: true, dmPolicy: input.dmPolicy },
  });

  return { bot, webhookUrl: input.webhookUrl, webhookSet };
}

/**
 * Disable the LINE channel. Creds stay in the secret store (Lark precedent)
 * so a re-connect with the same channel doesn't need a re-paste.
 */
export async function disconnectLineChannel(
  state: RuntimeState,
  agentSlug: string,
): Promise<void> {
  await setAgentChannel(state, agentSlug, { line: { enabled: false } });
}

/**
 * Change who can chat with an already-connected channel, whether a visitor's
 * turn there may run commands (visitor-turn.ts), and whether it answers
 * @-mentions in LINE groups. A setting left out keeps what it was (commands
 * still go off for linked members only). Returns what both ended up as.
 */
export async function updateLineDmPolicy(
  state: RuntimeState,
  agentSlug: string,
  dmPolicy: LineDmPolicy,
  visitorCommands?: boolean,
  groups?: boolean,
): Promise<{ visitorCommands: boolean; groups: boolean }> {
  let commands = false;
  let groupReplies = false;
  await setAgentChannel(state, agentSlug, (current) => {
    commands = nextVisitorCommands(current.line, dmPolicy, visitorCommands);
    groupReplies = typeof groups === "boolean" ? groups : current.line?.groups === true;
    return {
      line: {
        enabled: true,
        dmPolicy,
        ...(commands ? { visitorCommands: true } : {}),
        ...(groupReplies ? { groups: true } : {}),
      },
    };
  });
  return { visitorCommands: commands, groups: groupReplies };
}

/**
 * Durable identity of an agent's connected LINE channel, resolved from the
 * persisted creds — the register result is ephemeral, this is what the
 * control plane's reconcile/backfill reads after a restart.
 */
export async function lineBotInfoForAgent(agentSlug: string): Promise<LineBotInfo | null> {
  const keys = lineSecretKeys(agentSlug);
  const token = process.env[keys.accessToken];
  if (!token) return null;
  try {
    return await fetchLineBotInfo(token);
  } catch {
    return null;
  }
}
