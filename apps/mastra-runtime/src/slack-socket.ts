import WebSocket from "ws";

import { setAgentChannel, type RuntimeState } from "./agents.js";
import { slackSecretKeys } from "./channels.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";
import { disconnectSlackChannel, nextSlackChannel, slackApiPost, SlackRegisterError } from "./slack-register.js";

/** Slack identifies an app-level token's app in the socket's hello frame.
 * Tokens are opaque. Opening a URL alone cannot establish that the pasted
 * bot token belongs to the same app. Close the probe before enabling delivery. */
export function readSocketAppId(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { handshakeTimeout: 8_000 });
    const fail = () => {
      reject(new SlackRegisterError("socket_unavailable", "Slack did not complete the Socket Mode handshake."));
      ws.terminate();
    };
    const timer = setTimeout(fail, 10_000);
    ws.once("error", fail);
    ws.once("close", () => {
      clearTimeout(timer);
      reject(new SlackRegisterError("socket_closed", "Slack closed the connection before sending its app identity."));
    });
    ws.once("message", (data) => {
      try {
        const hello = JSON.parse(data.toString());
        if (hello.type !== "hello" || typeof hello.connection_info?.app_id !== "string") return fail();
        clearTimeout(timer);
        ws.close();
        resolve(hello.connection_info.app_id);
      } catch {
        fail();
      }
    });
  });
}

export async function inspectSlackSocketTokens(
  appToken: string,
  botToken: string,
  readHello = readSocketAppId,
) {
  if (!appToken.startsWith("xapp-") || !botToken.startsWith("xoxb-")) {
    throw new SlackRegisterError("invalid_tokens", "Use the app-level token (xapp-) and bot token (xoxb-) from the same Slack app.");
  }
  const auth = await slackApiPost("auth.test", botToken, new URLSearchParams());
  if (typeof auth.bot_id !== "string" || typeof auth.user_id !== "string" || typeof auth.team_id !== "string") {
    throw new SlackRegisterError("invalid_install", "Install the Slack app in your workspace and copy its bot token.");
  }
  const info = await slackApiPost("bots.info", botToken, new URLSearchParams({ bot: auth.bot_id }));
  const bot = info.bot as { app_id?: string; name?: string } | undefined;
  if (!bot?.app_id) throw new SlackRegisterError("missing_app", "Slack could not identify the installed bot.");
  const socket = await slackApiPost("apps.connections.open", appToken, new URLSearchParams());
  if (typeof socket.url !== "string" || !socket.url.startsWith("wss://")) {
    throw new SlackRegisterError("no_socket", "Enable Socket Mode and give the app-level token the connections:write scope.");
  }
  if (await readHello(socket.url) !== bot.app_id) {
    throw new SlackRegisterError("app_mismatch", "The two tokens belong to different Slack apps. Copy both from the same app.");
  }
  return {
    appId: bot.app_id, botUserId: auth.user_id, name: bot.name ?? null,
    teamId: auth.team_id, teamName: typeof auth.team === "string" ? auth.team : null,
  };
}

// Slack distributes messages between all sockets for an app. Serialize
// registration and disconnect so two local agents cannot claim the same app.
let mutations: Promise<unknown> = Promise.resolve();
function changeSocketChannel<T>(change: () => Promise<T>): Promise<T> {
  const result = mutations.then(change, change);
  mutations = result.catch(() => {});
  return result;
}

export function registerSlackSocketChannel(
  state: RuntimeState, store: RuntimeSecretStore,
  input: { agentSlug: string; appToken: string; botToken: string },
) {
  return changeSocketChannel(async () => {
    const bot = await inspectSlackSocketTokens(input.appToken, input.botToken);
    for (const row of state.rows) {
      if (row.slug !== input.agentSlug && row.channels?.slack?.enabled && process.env[slackSecretKeys(row.slug).appId] === bot.appId) {
        throw new SlackRegisterError("app_in_use", `This Slack app is connected to ${row.slug}. Create a separate app for this agent.`);
      }
    }
    const keys = slackSecretKeys(input.agentSlug);
    await patchRuntimeSecrets({
      env: state.env, store, namespace: "slack", source: "slack-socket",
      patch: {
        [keys.appToken]: input.appToken, [keys.botToken]: input.botToken,
        [keys.appId]: bot.appId, [keys.botUserId]: bot.botUserId,
        [keys.teamId]: bot.teamId, [keys.teamName]: bot.teamName,
      },
    });
    await setAgentChannel(state, input.agentSlug, (current) => ({
      slack: nextSlackChannel(current.slack, { enabled: true }),
    }));
    return bot;
  });
}

export function disconnectSlackSocketChannel(state: RuntimeState, agentSlug: string) {
  return changeSocketChannel(() => disconnectSlackChannel(state, agentSlug));
}
