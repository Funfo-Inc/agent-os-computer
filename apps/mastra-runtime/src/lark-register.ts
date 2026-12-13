// Lark/Feishu scan-to-create registration flow.
//
// `registerLarkApp` (from @larksuite/vercel-chat-adapter, re-exported from the
// node SDK) is a LONG-RUNNING async handshake: it surfaces a QR code, the user
// scans it in their Lark app to authorize creating a Custom App, and it then
// resolves with that new app's `{ client_id, client_secret }`. That can take
// minutes — far longer than an HTTP request should block — so we run it in the
// background and expose a small poll-able state machine:
//
//   POST /admin/channels/lark/register  → start (or return in-flight) → QR url
//   GET  /admin/channels/lark/register  → poll status until completed/expired
//
// On success we persist the minted creds to the runtime secret store (`lark`
// namespace → process.env LARK_APP_ID/SECRET), flip the agent's
// `channels.lark.enabled`, and reloadAgents() — which builds the Lark adapter
// and opens its WebSocket. State is in-memory: Lark requires the workspace to be
// always-on, so the process stays alive across the scan; a restart mid-scan
// just means the user re-initiates (the QR would have expired anyway).

import { registerLarkApp } from "@larksuite/vercel-chat-adapter";

import { setAgentChannel, type RuntimeState } from "./agents.js";
import { larkSecretKeys } from "./channels.js";
import { fetchLarkBotInfo, type LarkBotInfo } from "./lark-bot-info.js";
import { patchRuntimeSecrets, type RuntimeSecretStore } from "./secrets.js";

export type LarkRegistrationStatus =
  | "pending"
  | "awaiting_scan"
  | "completed"
  | "error"
  | "expired";

type LarkRegistration = {
  agentSlug: string;
  status: LarkRegistrationStatus;
  qrUrl?: string;
  expireIn?: number;
  error?: string;
  // Identity of the minted app, stamped on completion so the control plane's
  // status poll can persist it into the mirror (registration state itself is
  // ephemeral — after a restart the durable env creds are the source instead).
  appId?: string;
  domain?: "lark" | "feishu";
  bot?: LarkBotInfo | null;
  startedAt: number;
  abort: AbortController;
};

export type LarkRegistrationView = {
  agentSlug: string;
  status: LarkRegistrationStatus;
  qrUrl?: string;
  expireIn?: number;
  error?: string;
  appId?: string;
  domain?: "lark" | "feishu";
  bot?: LarkBotInfo | null;
};

// Keyed by agent slug; one in-flight registration per agent.
const registrations = new Map<string, LarkRegistration>();

function view(reg: LarkRegistration): LarkRegistrationView {
  return {
    agentSlug: reg.agentSlug,
    status: reg.status,
    qrUrl: reg.qrUrl,
    expireIn: reg.expireIn,
    error: reg.error,
    appId: reg.appId,
    domain: reg.domain,
    bot: reg.bot,
  };
}

function isActive(status: LarkRegistrationStatus): boolean {
  return status === "pending" || status === "awaiting_scan";
}

/**
 * Start (or return the in-flight) Lark registration for an agent. Idempotent:
 * calling again while a scan is pending returns the same QR rather than minting
 * a second one.
 */
export function startLarkRegistration(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  agentSlug: string,
): LarkRegistrationView {
  const existing = registrations.get(agentSlug);
  if (existing && isActive(existing.status)) return view(existing);

  const abort = new AbortController();
  const reg: LarkRegistration = {
    agentSlug,
    status: "pending",
    startedAt: Date.now(),
    abort,
  };
  registrations.set(agentSlug, reg);

  void runRegistration(deps, reg);
  return view(reg);
}

async function runRegistration(
  deps: { state: RuntimeState; store: RuntimeSecretStore },
  reg: LarkRegistration,
): Promise<void> {
  try {
    const result = await registerLarkApp({
      onQRCodeReady: ({ url, expireIn }) => {
        reg.qrUrl = url;
        reg.expireIn = expireIn;
        reg.status = "awaiting_scan";
      },
      onStatusChange: () => {
        // polling / slow_down / domain_switched — keep awaiting the scan.
      },
      signal: reg.abort.signal,
    });

    // Persist the minted app creds (→ process.env) BEFORE reload, so the
    // channels resolver sees them when buildAgents runs. Keys are namespaced per
    // agent (LARK_APP_ID__<slug>) so a second agent's registration can't clobber
    // this one's app — every scan mints a distinct Lark Custom App.
    //
    // The brand matters as much as the creds: when the scanning user's tenant
    // is on Lark international, the register flow switches domains mid-poll and
    // mints the app THERE (`user_info.tenant_brand === "lark"`). The adapter
    // defaults to the Feishu API domain, so without the persisted brand the WS
    // connect fails with 1000040351 "Incorrect domain name" — the resolver
    // (channels.ts) reads it to pick the matching domain.
    const keys = larkSecretKeys(reg.agentSlug);
    const domain = result.user_info?.tenant_brand === "lark" ? "lark" : "feishu";
    await patchRuntimeSecrets({
      env: deps.state.env,
      store: deps.store,
      namespace: "lark",
      patch: {
        [keys.appId]: result.client_id,
        [keys.appSecret]: result.client_secret,
        [keys.domain]: domain,
      },
      source: "lark-register",
    });

    // Flip the agent's channel flag — setAgentChannel merges (preserving any
    // web channel) and reloads agents, which builds the Lark adapter and opens
    // its WebSocket.
    await setAgentChannel(deps.state, reg.agentSlug, { lark: { enabled: true } });

    // Stamp the minted app's identity so the control plane's next status poll
    // can persist it (bot name/avatar = what the user sees inside Lark).
    reg.appId = result.client_id;
    reg.domain = domain;
    reg.bot = await fetchLarkBotInfo(result.client_id, result.client_secret, domain);

    reg.status = "completed";
  } catch (err) {
    reg.status = reg.abort.signal.aborted ? "expired" : "error";
    reg.error = err instanceof Error ? err.message : String(err);
  }
}

/** Current registration state for an agent, or null if none was started. */
export function getLarkRegistration(agentSlug: string): LarkRegistrationView | null {
  const reg = registrations.get(agentSlug);
  return reg ? view(reg) : null;
}

/** Abort an in-flight registration (e.g. the user cancelled). */
export function cancelLarkRegistration(agentSlug: string): void {
  const reg = registrations.get(agentSlug);
  if (reg && isActive(reg.status)) reg.abort.abort();
}

/**
 * Forget an agent's registration entirely. Called on disconnect: a `completed`
 * (or terminal `error`) entry otherwise lingers in the map forever, and the
 * control plane's GET reconcile would keep reading it and flip the disabled
 * mirror back to `active` — resurrecting a channel the user just disconnected.
 * Aborts any in-flight scan first so the background handshake stops too.
 */
export function clearLarkRegistration(agentSlug: string): void {
  const reg = registrations.get(agentSlug);
  if (reg && isActive(reg.status)) reg.abort.abort();
  registrations.delete(agentSlug);
}
