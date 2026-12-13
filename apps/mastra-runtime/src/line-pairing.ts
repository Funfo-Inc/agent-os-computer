// LINE DM pairing gate.
//
// A LINE Official Account is publicly friendable, so an agent's LINE DMs
// default to `paired`: only LINE users linked to a workspace member get agent
// replies. The link is created by DMing a 6-digit code (minted in the web app)
// to the bot; the control plane owns link state (`line_user_links`), the
// runtime only asks. The gate itself is shared with iMessage
// (channel-pairing.ts); this module supplies LINE's copy and control-plane
// routes.

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";

import {
  clearChannelLinkCache,
  withChannelPairingGate,
  type ChannelDmPolicy,
  type ChannelPairingClient,
} from "./channel-pairing.js";
import { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

const PAIRING_PROMPT =
  "This chat isn't linked to an agent computer member yet. Open this agent's Channels tab in the agent computer, get a 6-digit pairing code, and send it here to link your LINE account.";
const CODE_INVALID =
  "That pairing code is invalid or has expired. Mint a fresh one from the agent's Channels tab and try again.";

export type LineDmPolicy = ChannelDmPolicy;

export type LinePairingClient = ChannelPairingClient;

/** Test hook: clear the module-level link cache. */
export function clearLineLinkCache(): void {
  clearChannelLinkCache();
}

/** Control-plane-backed client (the default outside tests). */
export function controlPlaneLinePairingClient(agentSlug: string): LinePairingClient {
  return {
    async isLinked(lineUserId) {
      const env = loadEnv();
      if (!env.agentOsApiUrl) return false;
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/line/links`,
        env.gatewaySecret,
        { tenantId: env.tenantId, agentSlug, lineUserId },
      );
      if (!response.ok) return false;
      const body = (await response.json().catch(() => null)) as { linked?: unknown } | null;
      return body?.linked === true;
    },
    async claim(code, lineUserId, lineDisplayName) {
      const env = loadEnv();
      if (!env.agentOsApiUrl) return { ok: false, displayName: null };
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/line/pairing/claim`,
        env.gatewaySecret,
        {
          tenantId: env.tenantId,
          agentSlug,
          code,
          lineUserId,
          ...(lineDisplayName ? { displayName: lineDisplayName } : {}),
        },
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

/**
 * Wrap channel handlers with the LINE pairing gate. Returns the handlers
 * unchanged for `open` policy so the wrapper costs nothing where it isn't
 * wanted.
 */
export function withLinePairingGate(
  handlers: ChannelHandlers,
  options: {
    agentSlug: string;
    dmPolicy: LineDmPolicy;
    client?: LinePairingClient;
    /** Test hook: clock override. */
    now?: () => number;
  },
): ChannelHandlers {
  const gated = withChannelPairingGate(handlers, {
    platform: "line",
    agentSlug: options.agentSlug,
    dmPolicy: options.dmPolicy,
    client: options.client ?? controlPlaneLinePairingClient(options.agentSlug),
    copy: { pairingPrompt: PAIRING_PROMPT, codeInvalid: CODE_INVALID },
    ...(options.now ? { now: options.now } : {}),
  });
  if (gated === handlers) return handlers;
  // A group mention isn't gated: the owner switched group replies on for
  // anyone in the group, its turn is a visitor's (visitor-turn.ts), and a
  // member's LINE id is only there when they consented, so there may be
  // nobody to pair. A pairing prompt in a group would go to everyone, too.
  const byChat = (key: "onDirectMessage" | "onMention" | "onSubscribedMessage"): ChannelHandlers[typeof key] => {
    const open = handlers[key];
    const closed = gated[key];
    if (open === false || closed === false) return false;
    const handler: ChannelHandler = async (thread, message, defaultHandler, ctx) => {
      const entry = thread.isDM === false ? open : closed;
      if (entry) await entry(thread, message, defaultHandler, ctx);
      else await defaultHandler(thread, message);
    };
    return handler;
  };
  return {
    ...gated,
    onDirectMessage: byChat("onDirectMessage"),
    onMention: byChat("onMention"),
    onSubscribedMessage: byChat("onSubscribedMessage"),
  };
}
