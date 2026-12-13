// Email (AgentMail) channel registration flow.
//
// BYO AgentMail account, LINE-shaped (line-register.ts): the operator pastes an
// API key and the inbox address. Registration is SYNCHRONOUS: validate the pair,
// register this agent's webhook for that inbox, persist the creds, flip the
// agent's channel flag. Nothing to paste back, since AgentMail's webhooks are
// API-managed.
//
// Order matters, same reasoning as Lark/LINE: creds go into the secret store
// (→ process.env) BEFORE `setAgentChannel` triggers `reloadAgents`, so the
// channels resolver (channels.ts) sees them when it rebuilds the agent.

import { setAgentChannel, type RuntimeState } from "./agents.js";
import {
  agentMailWebhooksFor,
  createAgentMailWebhook,
  deleteAgentMailWebhook,
  emailSecretKeys,
  fetchAgentMailInbox,
  inboxIdentityPatch,
  updateAgentMailInbox,
} from "./email-adapter.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";

export { EmailCredentialError } from "./email-adapter.js";

export type EmailRegisterResult = {
  inboxId: string;
  email: string;
  displayName: string | null;
  webhookUrl: string;
};

/**
 * Best-effort removal of a webhook this agent no longer uses. A leftover keeps
 * POSTing and failing signature checks (noisy but harmless), so a failure only
 * logs.
 */
async function dropWebhook(apiKey: string | undefined, webhookId: string, agentSlug: string): Promise<void> {
  if (!apiKey) return;
  try {
    await deleteAgentMailWebhook(apiKey, webhookId);
  } catch (err) {
    console.warn(
      `[email-register] could not delete AgentMail webhook ${webhookId} for agent ${agentSlug}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

export async function registerEmailChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  input: { agentSlug: string; agentName: string; apiKey: string; inbox: string; webhookUrl: string },
): Promise<EmailRegisterResult> {
  const apiKey = input.apiKey.trim();
  // Validate BEFORE persisting anything: a typo'd paste should fail the connect
  // POST (EmailCredentialError → 422), not wedge the agent.
  const inbox = await fetchAgentMailInbox(apiKey, input.inbox.trim());

  const keys = emailSecretKeys(input.agentSlug);
  const previousKey = process.env[keys.apiKey];
  const previousWebhook = process.env[keys.webhookId];

  // Two webhooks on one URL would each deliver every email. Clear the URL first:
  // our own previous one, and any a connect that died halfway left behind.
  if (previousWebhook) await dropWebhook(previousKey ?? apiKey, previousWebhook, input.agentSlug);
  const stale = await agentMailWebhooksFor(apiKey, input.webhookUrl).catch(() => []);
  for (const webhookId of stale) await dropWebhook(apiKey, webhookId, input.agentSlug);

  // The signing secret comes back with the create call.
  const webhook = await createAgentMailWebhook(apiKey, { url: input.webhookUrl, inboxId: inbox.inboxId });
  try {
    await patchRuntimeSecrets({
      env: deps.state.env,
      store: deps.store,
      namespace: "email",
      patch: {
        [keys.apiKey]: apiKey,
        [keys.inboxId]: inbox.inboxId,
        [keys.inboxEmail]: inbox.email,
        [keys.webhookSecret]: webhook.secret,
        [keys.webhookId]: webhook.id,
      },
      source: "email-register",
    });
    await setAgentChannel(deps.state, input.agentSlug, { email: { enabled: true } });
  } catch (err) {
    // Nothing references the new webhook yet, so don't leave it orphaned.
    await dropWebhook(apiKey, webhook.id, input.agentSlug);
    throw err;
  }

  // Mail should come from the agent, not from "AgentMail". Best effort: a key
  // that can't change the inbox still leaves a working channel.
  const identity = inboxIdentityPatch(inbox, input.agentName);
  if (identity) {
    await updateAgentMailInbox(apiKey, inbox.inboxId, identity).catch((err) => {
      console.warn(
        `[email-register] could not set the inbox's name for agent ${input.agentSlug}:`,
        err instanceof Error ? err.message : err,
      );
    });
  }

  return {
    inboxId: inbox.inboxId,
    email: inbox.email,
    displayName: identity?.display_name ?? inbox.displayName,
    webhookUrl: input.webhookUrl,
  };
}

/**
 * Disable the channel and delete its webhook, so AgentMail stops retrying
 * against a route that now 404s. The API key stays in the secret store (LINE
 * precedent); the signing secret goes with its webhook.
 */
export async function disconnectEmailChannel(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
): Promise<void> {
  const keys = emailSecretKeys(agentSlug);
  const webhookId = process.env[keys.webhookId];
  if (webhookId) await dropWebhook(process.env[keys.apiKey], webhookId, agentSlug);
  await setAgentChannel(deps.state, agentSlug, { email: { enabled: false } });
  await patchRuntimeSecrets({
    env: deps.state.env,
    store: deps.store,
    namespace: "email",
    patch: { [keys.webhookSecret]: null, [keys.webhookId]: null },
    source: "email-disconnect",
  });
}
