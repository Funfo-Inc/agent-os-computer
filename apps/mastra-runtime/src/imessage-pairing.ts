// iMessage DM pairing gate.
//
// An iMessage line is textable by anyone who has the number, so an agent's
// iMessage DMs default to `paired` (channel-pairing.ts): only senders whose
// handle (phone number or Apple ID email) is linked to an agent computer
// member get agent replies. The member mints a 6-digit code in the web app and
// texts it to the agent's number; the control plane owns link state
// (`channel_user_links`, platform `imessage`), the runtime only asks.

import type { ChannelHandlers } from "@mastra/core/channels";

import {
  withChannelPairingGate,
  type ChannelDmPolicy,
  type ChannelPairingClient,
} from "./channel-pairing.js";
import { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

const PAIRING_PROMPT =
  "This number isn't linked to an agent computer member yet. Open this agent's Channels tab in the agent computer, get a 6-digit pairing code, and text it here to link your phone.";
const CODE_INVALID =
  "That pairing code is invalid or has expired. Get a fresh one from the agent's Channels tab and try again.";

/** Control-plane-backed client (the default outside tests). */
export function controlPlaneImessagePairingClient(agentSlug: string): ChannelPairingClient {
  return {
    async isLinked(handle) {
      const env = loadEnv();
      if (!env.agentOsApiUrl) return false;
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/imessage/links`,
        env.gatewaySecret,
        { tenantId: env.tenantId, agentSlug, handle },
      );
      if (!response.ok) return false;
      const body = (await response.json().catch(() => null)) as { linked?: unknown } | null;
      return body?.linked === true;
    },
    async claim(code, handle) {
      const env = loadEnv();
      if (!env.agentOsApiUrl) return { ok: false, displayName: null };
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/imessage/pairing/claim`,
        env.gatewaySecret,
        { tenantId: env.tenantId, agentSlug, code, handle },
      );
      const body = (await response.json().catch(() => null)) as {
        ok?: unknown;
        displayName?: unknown;
      } | null;
      return {
        ok: response.ok && body?.ok === true,
        displayName: typeof body?.displayName === "string" ? body.displayName : null,
      };
    },
  };
}

export function withImessagePairingGate(
  handlers: ChannelHandlers,
  options: { agentSlug: string; dmPolicy: ChannelDmPolicy; client?: ChannelPairingClient },
): ChannelHandlers {
  return withChannelPairingGate(handlers, {
    platform: "imessage",
    agentSlug: options.agentSlug,
    dmPolicy: options.dmPolicy,
    client: options.client ?? controlPlaneImessagePairingClient(options.agentSlug),
    copy: { pairingPrompt: PAIRING_PROMPT, codeInvalid: CODE_INVALID },
  });
}
