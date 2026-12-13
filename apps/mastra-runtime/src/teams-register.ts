// Microsoft Teams channel registration flow.
//
// BYO bot, LINE-shaped (line-register.ts): there is no app-mint API we can
// drive with a pasted chain the way Slack's App-Config flow does, so the
// operator registers their own Entra app + Azure Bot (Microsoft's Teams CLI
// `teams app create` automates it) and pastes the App ID, client secret and
// tenant ID. Registration is SYNCHRONOUS — validate the credentials, persist
// them, flip the agent's channel flag — no poll-able state machine.
//
// Order matters, same reasoning as Lark/LINE: creds go into the secret store
// (→ process.env) BEFORE `setAgentChannel` triggers `reloadAgents`, so the
// channels resolver (channels.ts) sees them when it rebuilds the agent.
//
// Unlike LINE there is no webhook-endpoint API to call: the Azure Bot's
// messaging endpoint is configured by the operator (or minted by
// `teams app create --endpoint …`), so the connect UI shows the URL BEFORE
// the paste step and this module only echoes it back for the mirror row.

import { setAgentChannel, type RuntimeState } from "./agents.js";
import { teamsSecretKeys } from "./channels.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";

export type TeamsAppType = "SingleTenant" | "MultiTenant";

export type TeamsBotInfo = {
  /** Entra app (client) id — also the Azure Bot id and the manifest's botId. */
  appId: string;
  /** The customer's Entra tenant id; null for multi-tenant apps. */
  tenantId: string | null;
  appType: TeamsAppType;
  /**
   * The bot's display identity. Teams offers no cheap "who am I" call (a real
   * display-name lookup needs Graph permissions we don't require), so the
   * agent's own name is the identity — the manifest we generate names the
   * Teams app after the agent anyway.
   */
  displayName: string;
};

export type TeamsRegisterResult = {
  bot: TeamsBotInfo;
  webhookUrl: string;
};

/**
 * Prove the pasted credentials are a working bot identity by acquiring the
 * exact token the Bot Framework connector needs at send time
 * (client-credentials grant, scope api.botframework.com). A 200 validates
 * appId + secret (+ tenant for single-tenant apps); what it deliberately does
 * NOT prove is that the Azure Bot resource exists or that its messaging
 * endpoint points at this runtime — only a live message proves that, and the
 * connect UI points the operator at `teams app doctor` for self-diagnosis.
 *
 * Exported for tests.
 */
export async function validateTeamsCredentials(input: {
  appId: string;
  appPassword: string;
  tenantId: string | null;
  appType: TeamsAppType;
}): Promise<void> {
  // Multi-tenant bots authenticate against the Bot Framework's own tenant.
  const tokenTenant = input.appType === "MultiTenant" ? "botframework.com" : input.tenantId;
  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tokenTenant ?? "")}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: input.appId,
        client_secret: input.appPassword,
        scope: "https://api.botframework.com/.default",
      }),
    },
  );
  if (response.ok) return;

  // Entra error bodies carry an AADSTS code + description; surface the first
  // line so a typo'd paste fails the connect POST with a readable reason
  // instead of wedging the agent with dead creds.
  let detail = `Microsoft Entra rejected the credentials (HTTP ${response.status})`;
  try {
    const body = (await response.json()) as { error?: string; error_description?: string };
    const description = body.error_description?.split(/\r?\n/, 1)[0]?.trim();
    if (description) detail = description;
    else if (body.error) detail = body.error;
  } catch {
    // Non-JSON error body — keep the status-based message.
  }
  throw new TeamsCredentialError(detail);
}

/** A credential-validation failure the server route maps to HTTP 422. */
export class TeamsCredentialError extends Error {}

export async function registerTeamsChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: {
    agentSlug: string;
    agentName: string;
    appId: string;
    appPassword: string;
    tenantId: string | null;
    appType: TeamsAppType;
    webhookUrl: string;
  },
): Promise<TeamsRegisterResult> {
  // Validate BEFORE persisting anything (LINE precedent).
  await validateTeamsCredentials(input);

  const keys = teamsSecretKeys(input.agentSlug);
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "teams",
    patch: {
      [keys.appId]: input.appId,
      [keys.appPassword]: input.appPassword,
      [keys.tenantId]: input.tenantId,
      [keys.appType]: input.appType,
    },
    source: "teams-register",
  });

  // Flip the channel flag — setAgentChannel merges at the platform key and
  // reloads agents, which builds the Teams adapter from the env just patched.
  await setAgentChannel(deps.state, input.agentSlug, {
    teams: { enabled: true },
  });

  return {
    bot: {
      appId: input.appId,
      tenantId: input.tenantId,
      appType: input.appType,
      displayName: input.agentName,
    },
    webhookUrl: input.webhookUrl,
  };
}

/**
 * Disable the Teams channel. Creds stay in the secret store (Lark/LINE
 * precedent) so a re-connect with the same bot doesn't need a re-paste.
 */
export async function disconnectTeamsChannel(
  state: RuntimeState,
  agentSlug: string,
): Promise<void> {
  await setAgentChannel(state, agentSlug, { teams: { enabled: false } });
}
