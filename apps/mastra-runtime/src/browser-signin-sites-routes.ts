// `PUT /admin/browser-signins/sites`: the one writer of a website sign-in's
// allowed sites (browser-signin-sites.ts) on this agent computer.
//
// Like every `/admin/*` route it answers only to the gateway secret, so only
// the control plane reaches it, after checking that the person is the agent's
// owner (src/app/api/admin/tenants/[tenantId]/keychain/sites/route.ts). No
// agent tool writes the `browser` namespace, and the list lives in the
// encrypted secret store rather than a file on the volume, so an agent's own
// commands can't add a host either, even on a computer whose sandbox is off.

import { Hono } from "hono";

import { allowedSignInSites, changedSignInSites, signInSiteHost } from "./browser-signin-sites.js";
import type { RuntimeEnv } from "./config.js";
import {
  browserCredentialKey,
  browserMetaKey,
  credentialLabelSegment,
  parseBrowserCredentialMeta,
  patchRuntimeSecrets,
  readRuntimeSecretValues,
  type RuntimeSecretStore,
} from "./secrets.js";

const AGENT_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export type SignInSitesChange = {
  agent: string;
  label: string;
  add: string[];
  remove: string[];
};

function strings(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) return null;
  return value as string[];
}

/** The request, checked; an error message otherwise. Exported for the unit test. */
export function parseSignInSitesChange(body: unknown): SignInSitesChange | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "body must be an object";
  const record = body as Record<string, unknown>;
  const agent = typeof record.agent === "string" ? record.agent.trim() : "";
  if (!AGENT_SLUG_RE.test(agent)) return "agent must be an agent's slug";
  const label = typeof record.label === "string" ? record.label.trim() : "";
  if (!label || !credentialLabelSegment(label)) return "label is required";
  const add = strings(record.add);
  const remove = strings(record.remove);
  if (!add || !remove) return "add and remove must be lists of sites";
  if (add.length === 0 && remove.length === 0) return "nothing to change";
  const notAddress = add.find((site) => !signInSiteHost(site));
  if (notAddress !== undefined) return `${JSON.stringify(notAddress)} is not a web address`;
  return { agent, label, add, remove };
}

/**
 * Apply one change to the sign-in's metadata. Null when the agent holds no
 * sign-in by that name. The other fields of the blob (username, site) are
 * kept as they are.
 */
export async function applySignInSitesChange(input: {
  env: RuntimeEnv;
  store: RuntimeSecretStore;
  change: SignInSitesChange;
}): Promise<{ sites: string[] } | null> {
  const { agent, label, add, remove } = input.change;
  const values = readRuntimeSecretValues(input.store, "browser");
  if (!values[browserCredentialKey(agent, label)]) return null;
  const metaKey = browserMetaKey(agent, label);
  const meta = parseBrowserCredentialMeta(values[metaKey]);
  const sites = changedSignInSites(allowedSignInSites(meta), { add, remove });
  const blob = JSON.stringify({
    ...(meta.username ? { username: meta.username } : {}),
    ...(meta.site ? { site: meta.site } : {}),
    sites,
  });
  await patchRuntimeSecrets({
    env: input.env,
    store: input.store,
    namespace: "browser",
    patch: { [metaKey]: blob },
    source: "browser-signin-sites",
  });
  return { sites };
}

export function browserSignInSiteRoutes(input: { env: RuntimeEnv; store: RuntimeSecretStore }) {
  const app = new Hono();
  // One change at a time: each reads the list the last one wrote.
  let queue: Promise<unknown> = Promise.resolve();

  app.put("/", async (c) => {
    const change = parseSignInSitesChange(await c.req.json().catch(() => null));
    if (typeof change === "string") return c.json({ error: change }, 400);
    const run = queue.then(() => applySignInSitesChange({ env: input.env, store: input.store, change }));
    queue = run.catch(() => undefined);
    let result: { sites: string[] } | null;
    try {
      result = await run;
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
    if (!result) return c.json({ error: "no such sign-in" }, 404);
    return c.json({ ok: true, sites: result.sites });
  });

  return app;
}
