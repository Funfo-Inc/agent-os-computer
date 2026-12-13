import "server-only";

import { parseGoogleAdsClient } from "@/lib/connections/google-ads-client-parse";
import {
  googleApisForScopes,
  googleLaneApis,
  saysApiIsOff,
  type GoogleApi,
} from "@/lib/connections/google-own-app";
import { isLocalEdition } from "@/lib/local-edition";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, type EncryptedEnvelope } from "./crypto";
import { verifyGoogleOauthClient, workspaceGoogleAdsClient } from "./google-ads-client";

// A single encrypted Keychain item holds the saved clients in default-first order.
// The default retains the original on-disk shape so a one-app computer needs no migration.
const PROVIDER = "gws-client";

export type OwnGoogleApp = { id: string; secret: string };
type SavedApp = {
  client_id: string;
  client_secret: string;
  name?: string;
  verified_at?: string | null;
  saved_by?: string | null;
};
type StoredApp = SavedApp & { other_apps?: SavedApp[] };

type AppRow = {
  id: string;
  oauth_data_enc: EncryptedEnvelope | null;
  connected_by_user_id: string | null;
  updated_at: string | null;
};

async function findAppRow(tenantId: string): Promise<AppRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, connected_by_user_id, updated_at")
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .is("agent_id", null)
    .is("owner_user_id", null)
    .maybeSingle<AppRow>();
  if (error) throw new Error(`Google Cloud project lookup failed: ${error.message}`);
  return data ?? null;
}

async function readApps(tenantId: string) {
  const row = await findAppRow(tenantId);
  if (row) {
    // Fail closed on an unreadable envelope. A subsequent add must never erase it.
    if (!row.oauth_data_enc) throw new Error("Missing Google Cloud project credentials");
    const { other_apps = [], ...first } = decryptJson<StoredApp>(row.oauth_data_enc);
    first.verified_at ??= row.updated_at;
    first.saved_by ??= row.connected_by_user_id;
    return { row, apps: [first, ...other_apps] };
  }
  const legacy = isLocalEdition() ? await workspaceGoogleAdsClient(tenantId) : null;
  const apps: SavedApp[] = legacy
    ? [
        {
          client_id: legacy.clientId,
          client_secret: legacy.clientSecret,
          verified_at: legacy.verifiedAt,
          saved_by: legacy.savedBy,
        },
      ]
    : [];
  return { row, apps };
}

export function ownGoogleAppIsOptional(): boolean {
  return !isLocalEdition();
}

/** An explicit selection resolves only within this computer. Omission means the default. */
export async function ownGoogleApp(tenantId: string, clientId?: string | null): Promise<OwnGoogleApp | null> {
  const { apps } = await readApps(tenantId);
  const app = clientId == null ? apps[0] : apps.find((entry) => entry.client_id === clientId);
  return app ? { id: app.client_id, secret: app.client_secret } : null;
}

/**
 * What a refused Google call tells the agent computer about this app (the
 * `google-ads` and `google-analytics` lanes, which sign in only through it).
 * `"missing"`: connecting starts with making one. `"saved"`: connecting is one
 * sign-in, after the lane's APIs are on in the app's project, which
 * `enableApisUrl` opens. An app made for another Google agent never turned
 * them on, and Google only says so once someone is signed in.
 */
export type OwnGoogleAppHint =
  { googleApp: "missing" | "multiple" } | { googleApp: "saved"; enableApisUrl: string };

export async function ownGoogleAppHint(tenantId: string, apis: readonly GoogleApi[]): Promise<OwnGoogleAppHint> {
  const { apps } = await readApps(tenantId);
  if (apps.length > 1) return { googleApp: "multiple" };
  const lane = googleLaneApis(apis, apps[0]?.client_id);
  return lane ? { googleApp: "saved", enableApisUrl: lane.enableUrl } : { googleApp: "missing" };
}

/**
 * The saved projects, default first. One saved with no name answers its client
 * id as `name`: that is how the card and Keychain know it has none
 * (`googleAppIsNamed`), and they then call it by its project number
 * (`googleAppLabel`), never by the id.
 */
export async function ownGoogleAppRecords(tenantId: string) {
  const { apps } = await readApps(tenantId);
  return apps.map((app) => ({
    clientId: app.client_id,
    name: app.name || app.client_id,
    savedAt: app.verified_at ?? null,
    savedByUserId: app.saved_by ?? null,
  }));
}

/**
 * Whether new Google Workspace connections on this agent computer sign in
 * through its own app: always on a Mac (with none saved yet the card asks for
 * one), and in the cloud while one is saved.
 */
export async function usesOwnGoogleApp(tenantId: string): Promise<boolean> {
  if (isLocalEdition()) return true;
  return (await ownGoogleApp(tenantId)) !== null;
}

type AppError = { ok: false; status: 400 | 404 | 409 | 422 | 503; error: string };
type EditResult = { ok: true; removedId?: string } | AppError;
type AppEdit = (apps: SavedApp[]) => EditResult;

// Compare the encrypted revision when writing. Simultaneous admin edits can be
// retried against the winner without dropping other clients or changing their default.
async function editApps(tenantId: string, edit: AppEdit): Promise<EditResult> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { row, apps } = await readApps(tenantId);
    const result = edit(apps);
    if (!result.ok) return result;
    const [first, ...others] = apps;
    const table = supabaseAdmin().from("tenant_llm_oauth_creds");
    const payload = first && {
      connected_by_user_id: first.saved_by ?? null,
      oauth_data_enc: encryptJson({ ...first, other_apps: others } satisfies StoredApp),
      account_id: first.client_id,
      status: "active",
      updated_at: new Date().toISOString(),
    };
    if (!row) {
      if (!payload) return result;
      const { error } = await table.insert({ tenant_id: tenantId, provider: PROVIDER, ...payload });
      if (!error) return result;
      if (error.code === "23505") continue;
      throw new Error(`Google Cloud project save failed: ${error.message}`);
    }
    const write = payload ? table.update(payload) : table.delete();
    const { data, error } = await write
      .eq("id", row.id)
      .eq("oauth_data_enc->>iv", row.oauth_data_enc!.iv)
      .select("id");
    if (error) throw new Error(`Google Cloud project update failed: ${error.message}`);
    if (data?.length) return result;
  }
  return { ok: false, status: 409, error: "The saved Google Cloud projects changed. Try again." };
}

export type SaveOwnGoogleAppResult = { ok: true; clientId: string; removedId?: string } | AppError;
export type GoogleAppKeys = {
  tenantId: string;
  userId: string;
  clientId: string;
  clientSecret: string;
  /**
   * What the owner calls the project, 80 characters at most. Optional: left
   * out, a replaced project keeps its name, and a new one takes the Cloud
   * project id when the keys came as Google's JSON file, or stays unnamed.
   */
  name?: string;
  mode?: "add" | "replace";
  replaceClientId?: string;
};

export async function saveOwnGoogleApp(input: GoogleAppKeys): Promise<SaveOwnGoogleAppResult> {
  const parsed = parseGoogleAdsClient(input);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const probe = await verifyGoogleOauthClient(parsed);
  if (!probe.ok) return probe;
  const result = await editApps(input.tenantId, (apps) => {
    if (apps.length > 1 && input.mode !== "add" && !input.replaceClientId) {
      return { ok: false, status: 409, error: "Choose which saved Google Cloud project to replace." };
    }
    const existing = apps.findIndex((app) => app.client_id === parsed.clientId);
    const index =
      input.mode === "add"
        ? existing
        : input.replaceClientId
          ? apps.findIndex((app) => app.client_id === input.replaceClientId)
          : apps.length
            ? 0
            : -1;
    if (input.replaceClientId && index < 0) return appMissing();
    if (existing >= 0 && existing !== index) {
      return { ok: false, status: 409, error: "This OAuth client is already saved." };
    }
    const before = apps[index];
    const app: SavedApp = {
      client_id: parsed.clientId,
      client_secret: parsed.clientSecret,
      name: input.name?.trim().slice(0, 80) || before?.name || parsed.projectId,
      verified_at: new Date().toISOString(),
      saved_by: input.userId,
    };
    if (index < 0) apps.push(app);
    else apps[index] = app;
    return before && before.client_id !== app.client_id ? { ok: true, removedId: before.client_id } : { ok: true };
  });
  return result.ok ? { ...result, clientId: parsed.clientId } : result;
}

function appMissing(): AppError {
  return { ok: false, status: 404, error: "This Google Cloud project is no longer saved." };
}

export async function setDefaultGoogleApp(tenantId: string, clientId: string) {
  return editApps(tenantId, (apps) => {
    const index = apps.findIndex((app) => app.client_id === clientId);
    if (index < 0) return appMissing();
    apps.unshift(...apps.splice(index, 1));
    return { ok: true };
  });
}

export async function renameGoogleApp(tenantId: string, clientId: string, name: string) {
  return editApps(tenantId, (apps) => {
    const app = apps.find((app) => app.client_id === clientId);
    if (!app) return appMissing();
    app.name = name.trim().slice(0, 80);
    return { ok: true };
  });
}

export async function removeOwnGoogleApp(tenantId: string, clientId?: string) {
  return editApps(tenantId, (apps) => {
    if (apps.length > 1 && clientId === undefined) {
      return { ok: false, status: 409, error: "Choose which saved Google Cloud project to remove." };
    }
    const index = clientId === undefined ? 0 : apps.findIndex((app) => app.client_id === clientId);
    if (!apps[index]) return appMissing();
    if (isLocalEdition() && apps.length === 1) {
      return { ok: false, status: 400, error: "The Mac app needs at least one saved Google Cloud project." };
    }
    const [removed] = apps.splice(index, 1);
    return { ok: true, removedId: removed!.client_id };
  });
}

const PROBE_TIMEOUT_MS = 8_000;

/**
 * The APIs a sign-in needs that its project has turned off, as service ids.
 * A person makes the project by hand, and a forgotten API otherwise shows up
 * much later as a task that fails. An API that can't be reached counts as on:
 * only Google saying "disabled" is reported.
 */
export async function googleApisTurnedOff(accessToken: string, grantedScope: string): Promise<string[]> {
  const checks = googleApisForScopes(grantedScope).map(async (api) => {
    try {
      const res = await fetch(api.probe, {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (res.status !== 403) return null;
      return saysApiIsOff(res.status, await res.text()) ? api.service : null;
    } catch {
      return null;
    }
  });
  return (await Promise.all(checks)).filter((service): service is string => service !== null);
}
