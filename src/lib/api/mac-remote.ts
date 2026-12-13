import "server-only";

import { randomInt } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/server";
import { canCreateWorkspace } from "@/lib/workspace-creation";
import { MacSharingError, type MacLink } from "./mac-sharing";

/**
 * Using a Mac from other devices: the cloud's part (step 3 of
 * docs/plans/mac-remote-access.md).
 *
 * The cloud only gives a linked Mac an address and a tunnel to carry it, and
 * lists the person's Macs: `https://mac-<12 random>.<MAC_REMOTE_DOMAIN>`, a
 * Cloudflare Tunnel run by the Mac (its key goes to the Mac once, over the
 * Mac's link), and a CNAME from the address to the tunnel. Who may come in
 * is decided on the Mac: every browser is approved there, so a cloud sign-in
 * alone opens nothing.
 *
 * Free for invited accounts (decided 2026-12-10): someone allowed to create an
 * agent computer, or a member of one. A free account made only to share files
 * from a Mac is not.
 *
 * Settings: CLOUDFLARE_MAC_API_TOKEN (Account: Cloudflare Tunnel Edit, Zone:
 * DNS Edit on the Mac domain only), CLOUDFLARE_MAC_ACCOUNT_ID,
 * CLOUDFLARE_MAC_ZONE_ID and MAC_REMOTE_DOMAIN (.env.example). Without them
 * nothing here runs, and the Mac says it isn't set up yet.
 */

export type MacRemoteConfig = { apiToken: string; accountId: string; zoneId: string; domain: string };

export function macRemoteConfig(env: Record<string, string | undefined> = process.env): MacRemoteConfig | null {
  const apiToken = env.CLOUDFLARE_MAC_API_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_MAC_ACCOUNT_ID?.trim();
  const zoneId = env.CLOUDFLARE_MAC_ZONE_ID?.trim();
  const domain = env.MAC_REMOTE_DOMAIN?.trim().toLowerCase();
  if (!apiToken || !accountId || !zoneId || !domain) return null;
  if (!/^[0-9a-f]{32}$/.test(accountId) || !/^[0-9a-f]{32}$/.test(zoneId)) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return null;
  return { apiToken, accountId, zoneId, domain };
}

/** At most this many Macs open to other devices per account. */
export const MACS_PER_ACCOUNT = 10;

const LABEL_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** `mac-` and 12 random letters and digits: about 62 bits, naming nobody. */
export function newMacLabel(): string {
  let label = "mac-";
  for (let i = 0; i < 12; i++) label += LABEL_LETTERS[randomInt(LABEL_LETTERS.length)];
  return label;
}

export function macAddress(config: MacRemoteConfig, label: string): string {
  return `https://${label}.${config.domain}`;
}

const NOT_SET_UP = "Using a Mac from other devices isn't set up on Agent OS Cloud yet.";
const NO_ADDRESS = "Agent OS Cloud couldn't give this Mac an address. Try again.";

// --- Cloudflare ----------------------------------------------------------------

export class CloudflareError extends Error {
  constructor(public status: number, public codes: number[], message: string) { super(message); }
}

type CloudflareAnswer<T> = { success?: boolean; result?: T; errors?: { code?: number; message?: string }[] };

async function cloudflare<T>(config: MacRemoteConfig, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.apiToken}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const answer = (await response.json().catch(() => null)) as CloudflareAnswer<T> | null;
  if (!response.ok || answer?.success !== true) {
    const errors = answer?.errors ?? [];
    throw new CloudflareError(
      response.status,
      errors.map((error) => Number(error.code)).filter(Number.isFinite),
      `Cloudflare ${method} ${path.replace(/[0-9a-f-]{32,36}/g, "…")}: ${response.status} ${errors.map((error) => error.message).join("; ")}`,
    );
  }
  return answer.result as T;
}

function gone(error: unknown): boolean {
  return error instanceof CloudflareError && error.status === 404;
}

type Tunnel = { id: string; status?: string; deleted_at?: string | null };

async function readTunnel(config: MacRemoteConfig, id: string): Promise<Tunnel | null> {
  try {
    const tunnel = await cloudflare<Tunnel>(config, "GET", `/accounts/${config.accountId}/cfd_tunnel/${id}`);
    return tunnel.deleted_at ? null : tunnel;
  } catch (error) {
    if (gone(error)) return null;
    throw error;
  }
}

async function tunnelToken(config: MacRemoteConfig, id: string): Promise<string> {
  const token = await cloudflare<string>(config, "GET", `/accounts/${config.accountId}/cfd_tunnel/${id}/token`);
  if (typeof token !== "string" || token.length < 20) throw new Error("Cloudflare gave no tunnel token");
  return token;
}

async function addRecord(config: MacRemoteConfig, label: string, tunnelId: string): Promise<string> {
  const record = await cloudflare<{ id: string }>(config, "POST", `/zones/${config.zoneId}/dns_records`, {
    type: "CNAME",
    name: `${label}.${config.domain}`,
    content: `${tunnelId}.cfargotunnel.com`,
    proxied: true,
    ttl: 1,
    comment: "Agent OS: a Mac's address",
  });
  return record.id;
}

async function recordExists(config: MacRemoteConfig, id: string): Promise<boolean> {
  try {
    await cloudflare(config, "GET", `/zones/${config.zoneId}/dns_records/${id}`);
    return true;
  } catch (error) {
    if (gone(error)) return false;
    throw error;
  }
}

/** The address and the tunnel, each only if it is still there. */
async function deleteFromCloudflare(config: MacRemoteConfig, row: { tunnel_id: string; dns_record_id: string | null }): Promise<void> {
  if (row.dns_record_id) {
    await cloudflare(config, "DELETE", `/zones/${config.zoneId}/dns_records/${row.dns_record_id}`).catch((error) => {
      if (!gone(error)) throw error;
    });
  }
  // A tunnel with a connector still on cannot be deleted until its
  // connections are cleaned up.
  await cloudflare(config, "DELETE", `/accounts/${config.accountId}/cfd_tunnel/${row.tunnel_id}/connections`).catch(() => null);
  await cloudflare(config, "DELETE", `/accounts/${config.accountId}/cfd_tunnel/${row.tunnel_id}`).catch((error) => {
    if (!gone(error)) throw error;
  });
}

// --- Who may ---------------------------------------------------------------------

/** An invited account: one allowed to create an agent computer, or a member of one. */
export async function mayUseMacRemotely(userId: string): Promise<boolean> {
  const admin = supabaseAdmin();
  const { data } = await admin.auth.admin.getUserById(userId).catch(() => ({ data: null }));
  if (canCreateWorkspace(data?.user?.email ?? null)) return true;
  const { data: membership, error } = await admin.from("tenant_members").select("tenant_id").eq("user_id", userId).limit(1);
  if (error) throw new MacSharingError(503, "Agent OS Cloud is temporarily unavailable. Try again.");
  return (membership ?? []).length > 0;
}

// --- The rows ----------------------------------------------------------------------

type Row = {
  id: string; user_id: string; mac_id: string; mac_name: string; label: string;
  tunnel_id: string; dns_record_id: string | null;
};

/** The table isn't there yet: the app deploys before its migration. */
function missingTable(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

async function rowFor(link: MacLink): Promise<Row | null> {
  const { data, error } = await supabaseAdmin().from("mac_remote_tunnels").select("*")
    .eq("user_id", link.userId).eq("mac_id", link.macId).maybeSingle();
  if (missingTable(error)) throw new MacSharingError(503, NOT_SET_UP);
  if (error) throw new MacSharingError(503, NO_ADDRESS);
  return (data as Row | null) ?? null;
}

// --- What the routes call ------------------------------------------------------------

export type MacRemoteGrant = { address: string; token: string };

/**
 * This Mac's address and its tunnel's key, made the first time and the same
 * after: the Mac's browsers stay approved for the same address.
 */
export async function openMacRemote(link: MacLink, input: { macName?: unknown } = {}): Promise<MacRemoteGrant> {
  const config = macRemoteConfig();
  if (!config) throw new MacSharingError(503, NOT_SET_UP);
  if (!(await mayUseMacRemotely(link.userId))) {
    throw new MacSharingError(403, "Using a Mac from other devices is open to invited accounts for now.");
  }
  const macName = typeof input.macName === "string" && input.macName.trim()
    ? input.macName.replace(/\s+/g, " ").trim().slice(0, 100)
    : link.macName;
  const admin = supabaseAdmin();

  try {
    const existing = await rowFor(link);
    if (existing) {
      const tunnel = await readTunnel(config, existing.tunnel_id);
      if (tunnel) {
        // The address may have been deleted by hand: make it again.
        let recordId = existing.dns_record_id;
        if (!recordId || !(await recordExists(config, recordId))) recordId = await addRecord(config, existing.label, existing.tunnel_id);
        await admin.from("mac_remote_tunnels")
          .update({ mac_name: macName, dns_record_id: recordId, updated_at: new Date().toISOString() })
          .eq("id", existing.id);
        return { address: macAddress(config, existing.label), token: await tunnelToken(config, existing.tunnel_id) };
      }
      // The tunnel is gone: start over with a new address.
      await deleteFromCloudflare(config, existing);
      await admin.from("mac_remote_tunnels").delete().eq("id", existing.id);
    }

    const { count, error: countError } = await admin.from("mac_remote_tunnels")
      .select("id", { count: "exact", head: true }).eq("user_id", link.userId);
    if (countError) throw new MacSharingError(503, NO_ADDRESS);
    if ((count ?? 0) >= MACS_PER_ACCOUNT) {
      throw new MacSharingError(409, `This account already has ${MACS_PER_ACCOUNT} Macs open to other devices. Turn one off first.`);
    }

    const label = newMacLabel();
    const tunnel = await cloudflare<Tunnel>(config, "POST", `/accounts/${config.accountId}/cfd_tunnel`, {
      name: `agent-os-${label}`,
      config_src: "local",
    });
    const { data: inserted, error: insertError } = await admin.from("mac_remote_tunnels").insert({
      user_id: link.userId, mac_id: link.macId, mac_name: macName, label, tunnel_id: tunnel.id,
    }).select("*").single();
    if (insertError || !inserted) {
      // Another request for this Mac made its row first: keep that one.
      await deleteFromCloudflare(config, { tunnel_id: tunnel.id, dns_record_id: null }).catch(() => null);
      if (insertError?.code === "23505") return await openMacRemote(link, input);
      throw new MacSharingError(503, NO_ADDRESS);
    }
    const row = inserted as Row;
    try {
      const recordId = await addRecord(config, label, tunnel.id);
      await admin.from("mac_remote_tunnels").update({ dns_record_id: recordId }).eq("id", row.id);
      return { address: macAddress(config, label), token: await tunnelToken(config, tunnel.id) };
    } catch (error) {
      await deleteFromCloudflare(config, { tunnel_id: tunnel.id, dns_record_id: null }).catch(() => null);
      await admin.from("mac_remote_tunnels").delete().eq("id", row.id);
      throw error;
    }
  } catch (error) {
    if (error instanceof MacSharingError) throw error;
    console.error("[mac-remote] open", error);
    throw new MacSharingError(503, NO_ADDRESS);
  }
}

/**
 * Off, or unlinked: the address and the tunnel are deleted, so the old
 * address answers nothing. The row goes only once Cloudflare has both gone,
 * so a failure is tried again the next time.
 */
export async function closeMacRemote(link: MacLink): Promise<void> {
  const config = macRemoteConfig();
  if (!config) return;
  let row: Row | null;
  try {
    row = await rowFor(link);
  } catch (error) {
    if (error instanceof MacSharingError && error.message === NOT_SET_UP) return;
    throw error;
  }
  if (!row) return;
  try {
    await deleteFromCloudflare(config, row);
  } catch (error) {
    console.error("[mac-remote] close", error);
    throw new MacSharingError(503, "Agent OS Cloud couldn't delete this Mac's address. Try again.");
  }
  await supabaseAdmin().from("mac_remote_tunnels").delete().eq("id", row.id);
}

export type ListedMac = { id: string; name: string; address: string; online: boolean };

/** The person's Macs open to other devices, for the computer menu. Online: its tunnel is connected now. */
export async function listMacs(userId: string): Promise<ListedMac[]> {
  const config = macRemoteConfig();
  if (!config) return [];
  const { data, error } = await supabaseAdmin().from("mac_remote_tunnels").select("*").eq("user_id", userId);
  if (missingTable(error)) return [];
  if (error) throw new MacSharingError(503, "Agent OS Cloud is temporarily unavailable. Try again.");
  const rows = ((data ?? []) as Row[]).filter((row) => row.dns_record_id);
  const listed = await Promise.all(rows.map(async (row) => {
    const tunnel = await readTunnel(config, row.tunnel_id).catch(() => undefined);
    // Deleted in Cloudflare: not listed. Unknown (Cloudflare didn't answer): offline.
    if (tunnel === null) return null;
    const online = tunnel?.status === "healthy" || tunnel?.status === "degraded";
    return { id: row.id, name: row.mac_name, address: macAddress(config, row.label), online };
  }));
  return listed
    .filter((mac): mac is ListedMac => mac !== null)
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}
