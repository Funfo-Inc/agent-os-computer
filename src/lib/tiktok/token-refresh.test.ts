import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CLAIM_HOLD_MS,
  mintTiktokToken,
  type StoredTiktokState,
  type TiktokConnection,
  type TiktokConnectionStore,
  type TiktokMintDeps,
  type TiktokRefreshAnswer,
} from "@/lib/tiktok/token-refresh";

/**
 * TikTok's refresh token rotates, so two requests renewing one connection at
 * once would end it. These pin the rules that prevent that, against a store
 * that behaves like the real row: every write is conditional on the version
 * that was read.
 */

const START = 1_800_000_000_000;

function expiredToken(extra: StoredTiktokState = {}): StoredTiktokState {
  return {
    refresh_token: "refresh-1",
    access_token: "access-1",
    expires_in: 7200,
    refresh_expires_in: 15_552_000,
    // Issued three hours ago: the two-hour access token has run out.
    tokens_issued_at: START - 3 * 3_600_000,
    scope: "user.info.basic,video.publish",
    open_id: "open-1",
    username: "tia",
    display_name: "Tia",
    client_key: "app-key",
    ...extra,
  };
}

function harness(state: StoredTiktokState | null, options: { status?: TiktokConnection["status"] } = {}) {
  let version = 1;
  let row: TiktokConnection | null = state
    ? { id: "row-1", status: options.status ?? "active", error: null, updatedAt: "v1", state }
    : null;
  let clock = START;
  const refreshCalls: string[] = [];
  const revoked: number[] = [];
  const orphaned: Array<{ accessToken: string; openId: string; connectionId: string }> = [];
  let answer: (refreshToken: string) => Promise<TiktokRefreshAnswer> = async (refreshToken) => ({
    ok: true,
    accessToken: `access-after-${refreshToken}`,
    refreshToken: `refresh-after-${refreshToken}`,
    expiresIn: 7200,
    refreshExpiresIn: 15_552_000,
    scope: "user.info.basic,video.publish",
  });
  let failWrites = false;
  // Runs once, at the start of the next mark: what another request does in that instant.
  let beforeMark: (() => void) | null = null;

  const bump = () => {
    version += 1;
    return `v${version}`;
  };
  const store: TiktokConnectionStore = {
    async read() {
      return row ? structuredClone(row) : null;
    },
    async writeIfUnchanged(connection, next) {
      if (failWrites) throw new Error("database is down");
      if (!row || row.id !== connection.id || row.updatedAt !== connection.updatedAt) return null;
      row = { ...row, state: structuredClone(next), updatedAt: bump() };
      return row.updatedAt;
    },
    async markBroken(connection, error) {
      beforeMark?.();
      if (!row || row.id !== connection.id || row.updatedAt !== connection.updatedAt) return false;
      row = { ...row, status: "error", error, updatedAt: bump() };
      return true;
    },
  };
  const deps: TiktokMintDeps = {
    store,
    clientKey: "app-key",
    async refresh(refreshToken) {
      refreshCalls.push(refreshToken);
      return answer(refreshToken);
    },
    async onRevoked() {
      revoked.push(clock);
    },
    async onOrphaned(input) {
      orphaned.push(input);
    },
    async pause(ms) {
      clock += ms;
    },
    now: () => clock,
  };
  return {
    deps,
    refreshCalls,
    revoked,
    orphaned,
    row: () => row,
    /** Change the row the way another request would: a new version every time. */
    change(next: Partial<TiktokConnection> | null) {
      row = next && row ? { ...row, ...next, updatedAt: bump() } : null;
    },
    setAnswer(next: typeof answer) {
      answer = next;
    },
    failWrites(on: boolean) {
      failWrites = on;
    },
    /** Something another request does between this one's last read and its mark. */
    beforeNextMark(change: () => void) {
      beforeMark = () => {
        beforeMark = null;
        change();
      };
    },
    advance(ms: number) {
      clock += ms;
    },
  };
}

test("a token that still has time is handed out without asking TikTok", async () => {
  const h = harness(expiredToken({ tokens_issued_at: START - 60_000 }));
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-1");
  assert.equal(result.ok && result.openId, "open-1");
  assert.deepEqual(h.refreshCalls, []);
});

test("a token inside the last two minutes is renewed early", async () => {
  const h = harness(expiredToken({ tokens_issued_at: START - 7200_000 + 90_000 }));
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-after-refresh-1");
});

test("an expired token is renewed, and the new pair replaces the old one", async () => {
  const h = harness(expiredToken());
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-after-refresh-1");
  assert.equal(result.ok && result.expiresAt, START + 7200_000);
  assert.deepEqual(h.refreshCalls, ["refresh-1"]);
  const stored = h.row()?.state;
  assert.equal(stored?.refresh_token, "refresh-after-refresh-1");
  assert.equal(stored?.access_token, "access-after-refresh-1");
  assert.equal(stored?.tokens_issued_at, START);
  assert.equal(stored?.username, "tia");
  // The claim is gone with the old pair.
  assert.equal(stored?.refresh_claimed_at, undefined);
});

test("two requests at once ask TikTok once, and both get the new token", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async (refreshToken) => {
    // TikTok takes a moment: the other request reads the row meanwhile.
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
    return {
      ok: true,
      accessToken: `access-after-${refreshToken}`,
      refreshToken: `refresh-after-${refreshToken}`,
      expiresIn: 7200,
      refreshExpiresIn: 15_552_000,
      scope: "",
    };
  });
  const [a, b, c] = await Promise.all([mintTiktokToken(h.deps), mintTiktokToken(h.deps), mintTiktokToken(h.deps)]);
  assert.deepEqual(h.refreshCalls, ["refresh-1"]);
  for (const result of [a, b, c]) assert.equal(result.ok && result.accessToken, "access-after-refresh-1");
  assert.equal(h.row()?.status, "active");
  assert.deepEqual(h.revoked, []);
});

test("a claim someone else holds is waited on, never taken over while it is live", async () => {
  // Claimed five seconds ago by a request that is still talking to TikTok.
  const h = harness(expiredToken({ refresh_claimed_at: START - 5_000 }));
  const result = await mintTiktokToken(h.deps);
  assert.deepEqual(h.refreshCalls, []);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.status, 502);
  assert.match(!result.ok ? result.error : "", /being renewed/);
  assert.equal(h.row()?.status, "active");
});

test("a waiting request gets the token as soon as the holder stores it", async () => {
  const h = harness(expiredToken({ refresh_claimed_at: START - 1_000 }));
  let waits = 0;
  h.deps.pause = async () => {
    waits += 1;
    // The holder finishes during the second wait.
    if (waits === 2) {
      h.change({
        state: expiredToken({ refresh_token: "refresh-2", access_token: "access-2", tokens_issued_at: START }),
      });
    }
  };
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-2");
  assert.deepEqual(h.refreshCalls, []);
});

test("a claim left by a request that died is taken over once it is too old to be live", async () => {
  const h = harness(expiredToken({ refresh_claimed_at: START - CLAIM_HOLD_MS - 1 }));
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-after-refresh-1");
  assert.deepEqual(h.refreshCalls, ["refresh-1"]);
});

test("TikTok refusing the stored token ends the connection and records the deletion once", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async () => ({ ok: false, error: "Refresh token is invalid or expired.", revoked: true }));
  const first = await mintTiktokToken(h.deps);
  assert.equal(!first.ok && first.status, 409);
  assert.equal(h.row()?.status, "error");
  assert.match(h.row()?.error ?? "", /Reconnect TikTok/);
  assert.equal(h.revoked.length, 1);
  // The next call finds a connection that needs a sign-in. Nothing is asked or recorded again.
  const second = await mintTiktokToken(h.deps);
  assert.equal(!second.ok && second.status, 409);
  assert.match(!second.ok ? second.error : "", /Reconnect TikTok/);
  assert.deepEqual(h.refreshCalls, ["refresh-1"]);
  assert.equal(h.revoked.length, 1);
});

test("a refusal of a token the connection no longer holds leaves the connection alone", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async () => {
    // A sign-in finished while TikTok was refusing the old token.
    h.change({ state: expiredToken({ refresh_token: "refresh-new", access_token: "access-new", tokens_issued_at: START }) });
    return { ok: false, error: "Refresh token is invalid or expired.", revoked: true };
  });
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-new");
  assert.equal(h.row()?.status, "active");
  assert.equal(h.row()?.state.refresh_token, "refresh-new");
  assert.deepEqual(h.revoked, []);
});

test("a sign-in that finishes in the instant before the connection is marked is not marked", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async () => ({ ok: false, error: "Refresh token is invalid or expired.", revoked: true }));
  // The refusal is read against the old token, and then, before the mark lands, the sign-in does.
  h.beforeNextMark(() => {
    h.change({ state: expiredToken({ refresh_token: "refresh-new", access_token: "access-new", tokens_issued_at: START }) });
  });
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-new");
  assert.equal(h.row()?.status, "active");
  assert.equal(h.row()?.error, null);
  // Nothing is deleted for a consent that was just given.
  assert.deepEqual(h.revoked, []);
});

test("a refresh keeps the time the person signed in", async () => {
  const h = harness(expiredToken({ signed_in_at: START - 5 * 24 * 3_600_000 }));
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok, true);
  // A removal at TikTok is dated against the sign-in, not against the last refresh.
  assert.equal(h.row()?.state.signed_in_at, START - 5 * 24 * 3_600_000);
  assert.equal(h.row()?.state.tokens_issued_at, START);
});

test("a refresh that outran a stale claim is not undone by the stale request's refusal", async () => {
  // Request A claimed long ago and is only now getting TikTok's answer:
  // meanwhile request B took the claim over and stored a new pair.
  const h = harness(expiredToken());
  let calls = 0;
  h.setAnswer(async (refreshToken) => {
    calls += 1;
    if (calls === 1) {
      h.advance(CLAIM_HOLD_MS + 1);
      const b = await mintTiktokToken(h.deps);
      assert.equal(b.ok && b.accessToken, "access-after-refresh-1");
      // TikTok already rotated the token for B, so A's is refused.
      return { ok: false, error: "Refresh token is invalid or expired.", revoked: true };
    }
    return {
      ok: true,
      accessToken: `access-after-${refreshToken}`,
      refreshToken: `refresh-after-${refreshToken}`,
      expiresIn: 7200,
      refreshExpiresIn: 15_552_000,
      scope: "",
    };
  });
  const a = await mintTiktokToken(h.deps);
  assert.equal(a.ok && a.accessToken, "access-after-refresh-1");
  assert.equal(h.row()?.status, "active");
  assert.deepEqual(h.revoked, []);
  assert.deepEqual(h.refreshCalls, ["refresh-1", "refresh-1"]);
});

test("a sign-in that starts during the refresh keeps its nonce, and gets the new token", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async (refreshToken) => {
    // Connect was pressed: the nonce is added to the row as it is now (claimed).
    const current = h.row()!;
    h.change({ state: { ...current.state, oauth_state: "nonce-1" } });
    return {
      ok: true,
      accessToken: `access-after-${refreshToken}`,
      refreshToken: `refresh-after-${refreshToken}`,
      expiresIn: 7200,
      refreshExpiresIn: 15_552_000,
      scope: "",
    };
  });
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-after-refresh-1");
  const stored = h.row()?.state;
  assert.equal(stored?.oauth_state, "nonce-1");
  assert.equal(stored?.refresh_token, "refresh-after-refresh-1");
  assert.equal(stored?.refresh_claimed_at, undefined);
});

test("a sign-in that finishes during the refresh is not overwritten by the refreshed pair", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async (refreshToken) => {
    h.change({ state: expiredToken({ refresh_token: "refresh-new", access_token: "access-new", tokens_issued_at: START }) });
    return {
      ok: true,
      accessToken: `access-after-${refreshToken}`,
      refreshToken: `refresh-after-${refreshToken}`,
      expiresIn: 7200,
      refreshExpiresIn: 15_552_000,
      scope: "",
    };
  });
  const result = await mintTiktokToken(h.deps);
  assert.equal(result.ok && result.accessToken, "access-new");
  assert.equal(h.row()?.state.refresh_token, "refresh-new");
});

test("disconnected during the refresh: nothing is stored, and the new token is ended", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async (refreshToken) => {
    h.change(null);
    return {
      ok: true,
      accessToken: `access-after-${refreshToken}`,
      refreshToken: `refresh-after-${refreshToken}`,
      expiresIn: 7200,
      refreshExpiresIn: 15_552_000,
      scope: "",
    };
  });
  const result = await mintTiktokToken(h.deps);
  assert.equal(!result.ok && result.status, 404);
  assert.equal(h.row(), null);
  assert.deepEqual(h.orphaned, [{ accessToken: "access-after-refresh-1", openId: "open-1", connectionId: "row-1" }]);
});

test("TikTok not answering lets go of the claim, so the next call can try at once", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async () => ({ ok: false, error: "fetch failed", revoked: false }));
  const first = await mintTiktokToken(h.deps);
  assert.equal(!first.ok && first.status, 502);
  assert.equal(h.row()?.status, "active");
  assert.equal(h.row()?.state.refresh_claimed_at, undefined);
  assert.equal(h.row()?.state.refresh_token, "refresh-1");
  h.setAnswer(async (refreshToken) => ({
    ok: true,
    accessToken: `access-after-${refreshToken}`,
    refreshToken: `refresh-after-${refreshToken}`,
    expiresIn: 7200,
    refreshExpiresIn: 15_552_000,
    scope: "",
  }));
  const second = await mintTiktokToken(h.deps);
  assert.equal(second.ok && second.accessToken, "access-after-refresh-1");
  assert.deepEqual(h.refreshCalls, ["refresh-1", "refresh-1"]);
  assert.deepEqual(h.revoked, []);
});

test("a rotated token that can't be saved marks the connection, since the stored one is dead", async () => {
  const h = harness(expiredToken());
  h.setAnswer(async (refreshToken) => {
    h.failWrites(true);
    return {
      ok: true,
      accessToken: `access-after-${refreshToken}`,
      refreshToken: `refresh-after-${refreshToken}`,
      expiresIn: 7200,
      refreshExpiresIn: 15_552_000,
      scope: "",
    };
  });
  const result = await mintTiktokToken(h.deps);
  assert.equal(!result.ok && result.status, 409);
  assert.equal(h.row()?.status, "error");
  assert.match(h.row()?.error ?? "", /could not be renewed/);
  // Not a withdrawn consent: nothing is deleted for it.
  assert.deepEqual(h.revoked, []);
});

test("connections that can't be used answer without asking TikTok", async () => {
  const none = harness(null);
  const noConnection = await mintTiktokToken(none.deps);
  assert.equal(!noConnection.ok && noConnection.status, 404);

  const pending = harness({ oauth_state: "nonce" }, { status: "pending" });
  const notSignedIn = await mintTiktokToken(pending.deps);
  assert.equal(!notSignedIn.ok && notSignedIn.status, 409);

  const otherApp = harness(expiredToken({ client_key: "old-app-key" }));
  const switched = await mintTiktokToken(otherApp.deps);
  assert.equal(!switched.ok && switched.status, 409);
  assert.equal(otherApp.row()?.status, "error");
  assert.match(otherApp.row()?.error ?? "", /switched TikTok apps/);

  for (const h of [none, pending, otherApp]) assert.deepEqual(h.refreshCalls, []);
});
