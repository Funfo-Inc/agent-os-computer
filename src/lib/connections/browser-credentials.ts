import "server-only";

import {
  agentBrowserSecretKeys,
  browserCredentialKey,
  browserMetaKey,
  browserTotpKey,
  credentialLabelFor,
  metaLabelFor,
  credentialLabelSegment,
  normalizeCredentialSegment,
} from "@/lib/connections/browser-credential-key";
import {
  allowedSignInSites,
  changedSignInSites,
  normalizeSignInSites,
} from "@/lib/connections/browser-signin-sites";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Website sign-in credentials for ONE agent's browser (`browser-credential`
 * lane) — the values `browser_fill_secret` types into a page.
 *
 * Why this exists at all: before it, the only way an agent could get through a
 * login wall was for someone to give it the password in chat. That one act
 * writes the password into the thread, into the agent-run span, and into the
 * prompt sent to the model provider. None of it can be unwound, and the trace
 * archive keeps a copy for the whole retention window. Masking cannot help —
 * once a value reaches the model it has already left.
 *
 * So the value never goes that way. It is saved here, straight into the
 * tenant's encrypted runtime secret store as
 * `BROWSER_CRED__<SLUG>__<LABEL>` under the `browser` namespace, which the
 * runtime deliberately does NOT mirror into `process.env`. The agent only ever
 * names a label; the runtime reads the value and types it.
 *
 * The value is write-only from here: status lists labels and dots, never
 * plaintext or any part of it, because nothing in the control plane needs to read a
 * password back and every read is a chance to leak one.
 *
 * Runtime halves: `browserCredentialKey` / `readBrowserCredential` in
 * apps/mastra-runtime/src/secrets.ts, and `makeFillSecretTool` in
 * apps/mastra-runtime/src/tools/browser.ts.
 */

const NAMESPACE = "browser";

/**
 * What every saved website password shows: dots, never any of its characters.
 * Agent computers before 0.396.0 send the password's first and last 4 as its
 * hint, so the hint they send is not used. Matches `BROWSER_PASSWORD_MASK` in
 * apps/mastra-runtime/src/secrets.ts.
 */
export const BROWSER_PASSWORD_HINT = "••••••••";

/** One masked row as the runtime's `/admin/secrets/runtime` reports it. */
type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  length?: number;
  updatedAt?: string;
  source?: string;
  /** In the clear ONLY for `BROWSER_META__*` rows (username/site JSON). */
  value?: string;
};

export type BrowserCredential = {
  /** The label the agent names — normalized, uppercase. */
  label: string;
  /** Masked hint, e.g. `hunt****ter2`. Never the value. */
  hint: string;
  updatedAt: string | null;
  /** Sign-in identifiers from the meta blob — displayed, never typed by the fill tool. */
  username: string | null;
  site: string | null;
  /**
   * The hosts the password may be typed on (browser-signin-sites.ts). The
   * agent computer refuses every other page and asks the owner.
   */
  sites: string[];
};

export type BrowserCredentialMeta = {
  username: string | null;
  site: string | null;
  /** The saved list, or null for a sign-in saved before it existed (`allowedSignInSites`). */
  sites: string[] | null;
};

/** Parse one `BROWSER_META__*` JSON blob (mirrors the runtime's parser). */
export function parseBrowserCredentialMeta(raw: string | undefined | null): BrowserCredentialMeta {
  if (!raw) return { username: null, site: null, sites: null };
  try {
    const parsed = JSON.parse(raw) as { username?: unknown; site?: unknown; sites?: unknown };
    return {
      username:
        typeof parsed.username === "string" && parsed.username.trim() ? parsed.username : null,
      site: typeof parsed.site === "string" && parsed.site.trim() ? parsed.site : null,
      sites: Array.isArray(parsed.sites) ? normalizeSignInSites(parsed.sites) : null,
    };
  } catch {
    return { username: null, site: null, sites: [] };
  }
}

export type BrowserCredentialStatus = {
  status: "active" | "disconnected";
  credentials: BrowserCredential[];
  error: string | null;
};

export async function getBrowserCredentialStatus(
  tenantId: string,
  agentSlug: string,
): Promise<BrowserCredentialStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const metaByLabel = new Map(
    rows
      .map((row) => {
        const label = typeof row.key === "string" ? metaLabelFor(row.key, agentSlug) : null;
        return label ? ([label, parseBrowserCredentialMeta(row.value)] as const) : null;
      })
      .filter((entry): entry is [string, BrowserCredentialMeta] => entry !== null),
  );
  const credentials = rows
    .map((row) => {
      const label = typeof row.key === "string" ? credentialLabelFor(row.key, agentSlug) : null;
      if (!label) return null;
      const meta = metaByLabel.get(label) ?? { username: null, site: null, sites: null };
      return {
        label,
        hint: BROWSER_PASSWORD_HINT,
        updatedAt: row.updatedAt ?? null,
        username: meta.username,
        site: meta.site,
        sites: allowedSignInSites(meta),
      };
    })
    .filter((row): row is BrowserCredential => row !== null)
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    status: credentials.length > 0 ? "active" : "disconnected",
    credentials,
    error: null,
  };
}

export type SaveCredentialResult = { ok: true } | { ok: false; status: 422; error: string };

export async function saveBrowserCredential(input: {
  tenantId: string;
  agentSlug: string;
  label: string;
  value: string;
  /** Optional email/username shown in the keychain and typed by the agent itself. */
  username?: string;
  /** Optional sign-in page URL, so the keychain says which account this is. */
  site?: string;
  /** Who saved it — recorded as the secret's `source`, an audit stamp. */
  connectedBy: string;
}): Promise<SaveCredentialResult> {
  // A name in any script works: one with no A–Z or 0–9 (e.g. Japanese) is
  // keyed in its encoded form (browser-credential-key.ts).
  const label = credentialLabelSegment(input.label);
  if (!label) {
    // Distinguish "no name" from "a name with no letter or number at all".
    return input.label.trim()
      ? { ok: false, status: 422, error: "The name needs at least one letter or number." }
      : { ok: false, status: 422, error: "Give the sign-in a name, e.g. the site it belongs to." };
  }
  // The key is `PREFIX__SLUG__LABEL` split on `__`, so a label that survives
  // normalization as `A__B` would parse back as a different credential.
  // Normalization already collapses runs, but guard the invariant explicitly
  // rather than trusting it from two files away.
  if (label.includes("__")) {
    return { ok: false, status: 422, error: "That name can't be used — try letters, numbers and single spaces." };
  }
  if (!input.value.trim()) {
    return { ok: false, status: 422, error: "The password can't be empty." };
  }

  // The allowed sites the sign-in already has: re-saving it keeps them. Read
  // before the password is written, so "already has" means saved before.
  // Wakes a sleeping agent computer, as the write below would anyway.
  const before = await listRuntimeSecrets(input.tenantId, { wake: true });
  const keyed = new Set(before.map((row) => row.key));
  const metaKey = browserMetaKey(input.agentSlug, label);
  const previous = keyed.has(browserCredentialKey(input.agentSlug, label))
    ? allowedSignInSites(parseBrowserCredentialMeta(before.find((row) => row.key === metaKey)?.value))
    : [];

  await patchRuntimeSecret(
    input.tenantId,
    browserCredentialKey(input.agentSlug, label),
    // NOT trimmed: leading/trailing whitespace can be part of a password, and
    // silently changing it produces a sign-in failure nobody can explain.
    input.value,
    `browser-credential:${input.connectedBy}`,
  );
  const username = input.username?.trim() ?? "";
  const site = normalizeSiteUrl(input.site);
  // The person typed or saw this site on the form they saved, so the
  // password may be typed there (browser-signin-sites.ts).
  const sites = changedSignInSites(previous, { add: site ? [site] : [] });
  await patchRuntimeSecret(
    input.tenantId,
    metaKey,
    // Written on EVERY save, so re-saving a sign-in without a username clears
    // the stale one instead of keeping it. Always with its list, even an
    // empty one: a blob without `sites` reads as saved before the list existed.
    JSON.stringify({ ...(username ? { username } : {}), ...(site ? { site } : {}), sites }),
    `browser-credential-meta:${input.connectedBy}`,
  );
  return { ok: true };
}

export type ChangeSitesResult =
  | { ok: true; sites: string[] }
  | { ok: false; status: 404 | 409 | 422; error: string };

/**
 * Add or remove allowed sites of one sign-in, through the agent computer's
 * own route (`PUT /admin/browser-signins/sites`), the only writer of the list
 * there. The caller has checked the person is the agent's owner
 * (`canAccessAgentSignIns`): the Allow on the chat card and Settings →
 * Keychain both come through src/app/api/admin/tenants/[tenantId]/keychain/sites.
 */
export async function changeBrowserCredentialSites(input: {
  tenantId: string;
  agentSlug: string;
  label: string;
  add?: string[];
  remove?: string[];
}): Promise<ChangeSitesResult> {
  try {
    const body = await tenantRuntimeApi<{ sites?: unknown }>(input.tenantId, "/admin/browser-signins/sites", {
      method: "PUT",
      body: JSON.stringify({
        agent: input.agentSlug,
        label: input.label,
        add: input.add ?? [],
        remove: input.remove ?? [],
      }),
    });
    return { ok: true, sites: Array.isArray(body?.sites) ? normalizeSignInSites(body.sites) : [] };
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      // The route's own 404 names the sign-in; any other is an agent
      // computer from before allowed sites, which has no such route.
      return err.bodyText.includes("no such sign-in")
        ? { ok: false, status: 404, error: "That sign-in no longer exists." }
        : {
            ok: false,
            status: 409,
            error: "Update the agent computer to choose the sites a sign-in may be typed on.",
          };
    }
    if (err instanceof RuntimeHttpError && err.status === 400) {
      return { ok: false, status: 422, error: "That isn't a website address." };
    }
    throw err;
  }
}

/**
 * Light touch on the site URL: trim, cap, and default the scheme to https so
 * the keychain can render it as a link. Not a validator — a odd-looking value
 * costs nothing and rejecting it would block saving the actual secret.
 */
function normalizeSiteUrl(raw: string | undefined): string {
  const site = raw?.trim() ?? "";
  if (!site) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(site) ? site : `https://${site}`;
  return withScheme.slice(0, 400);
}

/**
 * Remove a saved sign-in. Deletes the metadata blob with it, plus any legacy
 * 2FA seed saved under the same label before the seed lane was retired — a
 * seed left behind for a password that no longer exists is an orphaned
 * authentication secret nothing will ever use or show.
 */
export async function deleteBrowserCredential(input: {
  tenantId: string;
  agentSlug: string;
  label: string;
}): Promise<void> {
  await patchRuntimeSecret(
    input.tenantId,
    browserCredentialKey(input.agentSlug, input.label),
    null,
    "browser-credential:delete",
  );
  await patchRuntimeSecret(
    input.tenantId,
    browserTotpKey(input.agentSlug, input.label),
    null,
    "browser-credential-totp:delete",
  );
  await patchRuntimeSecret(
    input.tenantId,
    browserMetaKey(input.agentSlug, input.label),
    null,
    "browser-credential-meta:delete",
  );
}

/**
 * Remove EVERY sign-in an agent holds — each label's password, metadata and
 * any legacy 2FA seed — in one store write. Run before an agent is deleted
 * or changes owner: a sign-in is its owner's alone (`canAccessAgentSignIns`),
 * so it must not outlive their hold on the agent — not as an orphan nobody
 * can see, which a later agent reusing the slug would silently inherit, and
 * not as a password the next owner's agent could type.
 *
 * Throws on failure so callers can stop rather than hand the sign-ins on.
 * Wakes a sleeping agent computer (`passive: false`): skipping the purge
 * because the runtime was asleep would be exactly that hand-off.
 *
 * Normalization is lossy (`my-bot` and `my_bot` share `MY_BOT`), and two live
 * agents that share a segment literally share keys — purging for one would
 * wipe the other's. That pre-existing collision is left alone here, reported
 * as `skipped`, rather than resolved by deleting someone else's sign-ins.
 */
export async function purgeAgentBrowserCredentials(input: {
  tenantId: string;
  agentSlug: string;
}): Promise<{ purged: number; skipped?: "shared-key-segment" }> {
  const segment = normalizeCredentialSegment(input.agentSlug);
  const { data: siblings, error } = await supabaseAdmin()
    .from("agents")
    .select("slug, status")
    .eq("tenant_id", input.tenantId)
    .neq("slug", input.agentSlug);
  if (error) throw new Error(`agent lookup failed: ${error.message}`);
  const sharesSegment = (siblings ?? []).some(
    (row) => row.status !== "deleted" && normalizeCredentialSegment(row.slug) === segment,
  );
  if (sharesSegment) return { purged: 0, skipped: "shared-key-segment" };

  const rows = await listRuntimeSecrets(input.tenantId, { wake: true });
  const keys = agentBrowserSecretKeys(
    rows.map((row) => row.key).filter((key): key is string => typeof key === "string"),
    input.agentSlug,
  );
  if (keys.length === 0) return { purged: 0 };
  await tenantRuntimeApi<unknown>(input.tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({
      namespace: NAMESPACE,
      patch: Object.fromEntries(keys.map((key) => [key, null])),
      source: "browser-credential:purge",
    }),
  });
  return { purged: keys.length };
}

async function listRuntimeSecrets(
  tenantId: string,
  opts?: { wake?: boolean },
): Promise<RuntimeSecretStatusRow[]> {
  const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatusRow[] }>(
    tenantId,
    `/admin/secrets/runtime?namespace=${NAMESPACE}`,
    opts?.wake ? { passive: false } : undefined,
  );
  return Array.isArray(body?.secrets) ? body.secrets : [];
}

async function patchRuntimeSecret(
  tenantId: string,
  key: string,
  value: string | null,
  source: string,
): Promise<void> {
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace: NAMESPACE, patch: { [key]: value }, source }),
  });
}
