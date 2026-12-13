import "server-only";

import type { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/supabase/server";

import { clientApiError } from "./errors";
import { internalId } from "./ids";
import { bearerToken, clientKeyMode, hashClientKey, type ClientKeyMode } from "./keys";

/**
 * Who is calling the client API (docs/client-api.md). The key names a client
 * and a mode; everything a request may touch is then looked up through that
 * pair, so one client never sees another's agent computers, and a test key
 * never reaches a live one. Somebody else's id answers 404, like one that
 * doesn't exist.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type ClientAuth = {
  clientId: string;
  clientName: string;
  mode: ClientKeyMode;
};

export type ClientComputerStatus = "provisioning" | "ready" | "failed" | "deleted";

export type ClientComputer = {
  /** `api_client_computers.id`: the computer's id in the API, without its prefix. */
  id: string;
  /** Null while there is no agent computer behind the id: a creation that failed, or one deleted since. */
  tenantId: string | null;
  externalId: string;
  locale: string;
  status: ClientComputerStatus;
  /** The name the client asked for, on a computer it created. */
  name: string | null;
  ownerEmail: string | null;
  createdAt: string;
};

export const COMPUTER_COLUMNS =
  "id, client_id, mode, tenant_id, external_id, locale, status, name, owner_email, created_at";

export type ComputerRow = {
  id: string;
  tenant_id: string | null;
  external_id: string;
  locale: string;
  status: string;
  name: string | null;
  owner_email: string | null;
  created_at: string;
};

export function clientComputerFromRow(row: ComputerRow): ClientComputer {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    externalId: row.external_id,
    locale: row.locale,
    status: row.status as ClientComputerStatus,
    name: row.name,
    ownerEmail: row.owner_email,
    createdAt: row.created_at,
  };
}

/** A computer with an agent computer behind it, which is what every call but reading one needs. */
export type ReadyClientComputer = ClientComputer & { tenantId: string };

export function isReadyComputer(computer: ClientComputer): computer is ReadyClientComputer {
  return computer.status === "ready" && computer.tenantId !== null;
}

/** How often a key's "last used" time is written, at most. */
const LAST_USED_WRITE_MS = 60 * 60 * 1000;

const UNAUTHORIZED = "A valid key is required: send it as `Authorization: Bearer <key>`.";

export async function authorizeClient(
  request: Request,
): Promise<{ ok: true; auth: ClientAuth; admin: SupabaseAdmin } | { ok: false; response: NextResponse }> {
  const key = bearerToken(request.headers.get("authorization"));
  const mode = key ? clientKeyMode(key) : null;
  if (!key || !mode) return { ok: false, response: clientApiError(401, "unauthorized", UNAUTHORIZED) };

  const admin = supabaseAdmin();
  const { data: row, error } = await admin
    .from("api_client_keys")
    .select("id, client_id, mode, revoked_at, last_used_at")
    .eq("key_hash", hashClientKey(key))
    .maybeSingle();
  if (error) throw new Error(`api_client_keys: ${error.message}`);
  if (!row || row.revoked_at || row.mode !== mode) {
    return { ok: false, response: clientApiError(401, "unauthorized", UNAUTHORIZED) };
  }
  const { data: client, error: clientError } = await admin
    .from("api_clients")
    .select("id, name, status")
    .eq("id", row.client_id)
    .maybeSingle();
  if (clientError) throw new Error(`api_clients: ${clientError.message}`);
  if (!client || client.status !== "active") {
    return { ok: false, response: clientApiError(401, "unauthorized", UNAUTHORIZED) };
  }

  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > LAST_USED_WRITE_MS) {
    // Bookkeeping only: a request never waits for it or fails over it.
    void admin
      .from("api_client_keys")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", row.id)
      .then(
        () => undefined,
        () => undefined,
      );
  }
  return { ok: true, auth: { clientId: client.id, clientName: client.name, mode }, admin };
}

/** The agent computer a `cmp_…` id names, if this key may use it. */
export async function loadClientComputer(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  computer: string,
): Promise<ClientComputer | null> {
  const id = internalId("cmp", computer);
  if (!id) return null;
  const { data, error } = await admin
    .from("api_client_computers")
    .select(COMPUTER_COLUMNS)
    .eq("id", id)
    .eq("client_id", auth.clientId)
    .eq("mode", auth.mode)
    .maybeSingle();
  if (error?.code === "42703") {
    // The app is ahead of the migration that gave a computer its status
    // (20261119110000): every computer is then one staff linked, and ready.
    const linked = await admin
      .from("api_client_computers")
      .select("id, tenant_id, external_id, locale, created_at")
      .eq("id", id)
      .eq("client_id", auth.clientId)
      .eq("mode", auth.mode)
      .maybeSingle();
    if (linked.error) throw new Error(`api_client_computers: ${linked.error.message}`);
    return linked.data
      ? clientComputerFromRow({ ...linked.data, status: "ready", name: null, owner_email: null })
      : null;
  }
  if (error) throw new Error(`api_client_computers: ${error.message}`);
  return data ? clientComputerFromRow(data as ComputerRow) : null;
}

export function computerNotReady(): NextResponse {
  return clientApiError(409, "computer_not_ready", "This agent computer is not ready: it is still being created, or it failed or was deleted.");
}

export function computerNotFound(): NextResponse {
  return clientApiError(404, "not_found", "No agent computer with this id.");
}
