import type { TiktokStoredToken } from "@/lib/connections/tiktok-token";

/**
 * Handing out a TikTok access token, and renewing it when it has run out.
 *
 * TikTok's refresh token ROTATES: each refresh returns a new one and the old
 * one stops working, and a second refresh with the old one is refused. Two
 * requests renewing the same connection at once would end it. So:
 *
 *   - a refresh is taken by one caller at a time. The caller writes a claim
 *     into the connection, only if the connection is still what it read.
 *     Everyone else sees the claim and waits for the result, for as long as
 *     the claim's holder may still be talking to TikTok (CLAIM_HOLD_MS). A
 *     claim older than that was left by a request that died, and is taken
 *     over;
 *   - every write is "only if nobody changed the connection since I read
 *     it", so a sign-in that starts mid-refresh can't put the old token back,
 *     and the refresh can't drop that sign-in's nonce;
 *   - a refusal ends the connection only if the connection still holds the
 *     token that was refused, and marking it broken is conditional too: a
 *     sign-in that finishes in that instant is not marked.
 *
 * No database here: the connection is reached through `TiktokConnectionStore`
 * (tiktok-oauth.ts supplies the real one), so the interleavings can be tested.
 */

/** Longer than a refresh can take: the token request's timeout plus the store. */
export const CLAIM_HOLD_MS = 30_000;
/** Renew this long before the access token runs out. */
export const REFRESH_SKEW_MS = 120_000;
const WAIT_MS = 1500;
/** ~12 s of waiting for someone else's refresh, plus one of our own. */
const MAX_ATTEMPTS = 9;

export type StoredTiktokState = Partial<TiktokStoredToken> & {
  /** The nonce of a sign-in in progress. */
  oauth_state?: string;
  /** When a request took the right to refresh this token (ms). */
  refresh_claimed_at?: number;
};

export type TiktokConnection = {
  id: string;
  status: "pending" | "active" | "error" | null;
  error: string | null;
  /** The version of the row: writes are conditional on it. */
  updatedAt: string;
  state: StoredTiktokState;
};

export type TiktokConnectionStore = {
  /** The agent's connection as it is now, or null when it has none. */
  read(): Promise<TiktokConnection | null>;
  /**
   * Replace the stored state, only if the connection is unchanged since
   * `connection` was read. The new version, or null when someone changed it.
   */
  writeIfUnchanged(connection: Pick<TiktokConnection, "id" | "updatedAt">, state: StoredTiktokState): Promise<string | null>;
  /**
   * Mark the connection as needing a new sign-in, only if it is unchanged
   * since `connection` was read. False when someone changed it.
   */
  markBroken(connection: Pick<TiktokConnection, "id" | "updatedAt">, error: string): Promise<boolean>;
};

export type TiktokRefreshAnswer =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn: number; refreshExpiresIn: number; scope: string }
  /** `revoked`: TikTok refused the refresh token itself (invalid_grant). */
  | { ok: false; error: string; revoked: boolean };

export type TiktokMintDeps = {
  store: TiktokConnectionStore;
  /** The TikTok app in use. A token minted for another app can't be renewed by this one. */
  clientKey: string;
  refresh(refreshToken: string): Promise<TiktokRefreshAnswer>;
  /** TikTok no longer accepts the sign-in: what was stored under it must go. */
  onRevoked(): Promise<void>;
  /** The agent was disconnected while TikTok was asked: end the token it never stored. */
  onOrphaned(input: { accessToken: string; openId: string; connectionId: string }): Promise<void>;
  pause(ms: number): Promise<void>;
  now(): number;
};

export type MintedTiktokToken =
  | { ok: true; accessToken: string; expiresAt: number; openId: string; username: string | null; displayName: string | null }
  | { ok: false; status: number; error: string };

const RECONNECT = "the TikTok connection needs to be reconnected";
const NO_CONNECTION = "this agent has no TikTok connection";

export function tiktokAccessExpiresAt(token: StoredTiktokState): number {
  return token.expires_in && token.tokens_issued_at ? token.tokens_issued_at + token.expires_in * 1000 : 0;
}

function minted(token: StoredTiktokState): MintedTiktokToken {
  return {
    ok: true,
    accessToken: token.access_token as string,
    expiresAt: tiktokAccessExpiresAt(token),
    openId: token.open_id as string,
    username: token.username ?? null,
    displayName: token.display_name ?? null,
  };
}

type StoreOutcome = "stored" | "superseded" | "gone" | { failed: string };

/**
 * Store a refreshed pair. The connection may have changed while TikTok was
 * asked:
 *   - a sign-in started (a nonce was added): keep the nonce, store the pair;
 *   - a sign-in finished, so it holds another grant's token: leave it;
 *   - the agent was disconnected: there is nowhere to store it.
 */
async function storeRefreshed(
  store: TiktokConnectionStore,
  presentedRefreshToken: string,
  next: TiktokStoredToken,
): Promise<StoreOutcome> {
  let lastError = "the connection kept changing";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const current = await store.read();
      if (!current) return "gone";
      if (current.state.refresh_token !== presentedRefreshToken) return "superseded";
      const state: StoredTiktokState = current.state.oauth_state ? { ...next, oauth_state: current.state.oauth_state } : next;
      if (await store.writeIfUnchanged(current, state)) return "stored";
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { failed: lastError };
}

export async function mintTiktokToken(deps: TiktokMintDeps): Promise<MintedTiktokToken> {
  const { store } = deps;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const connection = await store.read();
    if (!connection) return { ok: false, status: 404, error: NO_CONNECTION };
    if (connection.status !== "active") return { ok: false, status: 409, error: connection.error ?? RECONNECT };
    const token = connection.state;
    if (!token.refresh_token || !token.open_id) return { ok: false, status: 409, error: RECONNECT };
    if (token.client_key && token.client_key !== deps.clientKey) {
      const marked = await store.markBroken(connection, "Agent OS switched TikTok apps; reconnect TikTok to keep this agent working.");
      if (!marked) continue; // it changed (a new sign-in): read it again
      return { ok: false, status: 409, error: RECONNECT };
    }
    if (token.access_token && tiktokAccessExpiresAt(token) > deps.now() + REFRESH_SKEW_MS) return minted(token);

    // Someone is refreshing, and may still be talking to TikTok. Presenting
    // the same refresh token now would get one of us refused; their new pair
    // will be in the connection shortly.
    if (token.refresh_claimed_at && deps.now() - token.refresh_claimed_at < CLAIM_HOLD_MS) {
      await deps.pause(WAIT_MS);
      continue;
    }
    const claimedVersion = await store.writeIfUnchanged(connection, { ...token, refresh_claimed_at: deps.now() });
    if (!claimedVersion) continue; // it changed as we claimed it: read it again

    const presented = token.refresh_token;
    const refreshed = await deps.refresh(presented);
    if (!refreshed.ok) {
      if (!refreshed.revoked) {
        // Nothing was rotated. Let go of the claim so the next call can try at once.
        const unclaimed: StoredTiktokState = { ...token };
        delete unclaimed.refresh_claimed_at;
        await store.writeIfUnchanged({ id: connection.id, updatedAt: claimedVersion }, unclaimed).catch(() => null);
        return { ok: false, status: 502, error: `TikTok didn't refresh the sign-in: ${refreshed.error}` };
      }
      // TikTok refused the token we presented. That ends the connection only
      // if it is still the connection's token: a sign-in that finished
      // meanwhile, or a refresh that outran a stale claim, stored a good one.
      const latest = await store.read();
      if (!latest) return { ok: false, status: 404, error: NO_CONNECTION };
      if (latest.status !== "active") return { ok: false, status: 409, error: latest.error ?? RECONNECT };
      if (latest.state.refresh_token && latest.state.refresh_token !== presented) continue;
      const marked = await store.markBroken(
        latest,
        "TikTok no longer accepts this sign-in (access was removed, or it expired). Reconnect TikTok.",
      );
      // It changed between the read and the mark (a sign-in finishing): read it again.
      if (!marked) continue;
      // The consent is gone, so what was stored under it goes too. The
      // connection is no longer active, so this happens once.
      await deps.onRevoked();
      return { ok: false, status: 409, error: RECONNECT };
    }

    // Store the new pair before anything else: the old refresh token is dead now.
    const next: TiktokStoredToken = {
      refresh_token: refreshed.refreshToken,
      access_token: refreshed.accessToken,
      expires_in: refreshed.expiresIn,
      refresh_expires_in: refreshed.refreshExpiresIn,
      tokens_issued_at: deps.now(),
      scope: refreshed.scope || token.scope || "",
      open_id: token.open_id,
      username: token.username ?? null,
      display_name: token.display_name ?? null,
      client_key: deps.clientKey,
      ...(token.signed_in_at ? { signed_in_at: token.signed_in_at } : {}),
    };
    const outcome = await storeRefreshed(store, presented, next);
    if (outcome === "stored") return minted(next);
    if (outcome === "superseded") continue; // a new sign-in landed: use it
    if (outcome === "gone") {
      // Disconnected while TikTok was asked. Its revoke was made with the
      // token before this one, so this one is ended too.
      await deps.onOrphaned({ accessToken: next.access_token, openId: token.open_id, connectionId: connection.id });
      return { ok: false, status: 404, error: NO_CONNECTION };
    }
    // The rotated token could not be saved, so the stored one is dead. Mark
    // the connection if it still holds that one.
    console.error(`[tiktok] could not store a refreshed token for connection ${connection.id}: ${outcome.failed}`);
    const dead = await store.read().catch(() => null);
    if (dead && dead.state.refresh_token === presented) {
      await store.markBroken(dead, "The TikTok sign-in could not be renewed. Reconnect TikTok.").catch(() => false);
    }
    return { ok: false, status: 409, error: RECONNECT };
  }
  return { ok: false, status: 502, error: "the TikTok sign-in is being renewed; try again in a moment" };
}
