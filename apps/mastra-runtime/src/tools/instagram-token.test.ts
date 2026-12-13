import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { RuntimeEnv } from "../config.js";
import { loadRuntimeSecretStore, type RuntimeSecretStore } from "../secrets.js";
import type { FetchLike } from "./instagram-api.js";
import {
  INSTAGRAM_RENEW_AFTER_MS,
  ensureFreshInstagramToken,
  initInstagramTokens,
  instagramTokenDue,
  resetInstagramTokensForTest,
  sweepInstagramTokens,
} from "./instagram-token.js";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const KEY = "INSTAGRAM_TOKEN__ISLA";

let root: string;
let env: RuntimeEnv;
let store: RuntimeSecretStore;

function seed(value: string, updatedAt: string): void {
  store.payload.records.catalog = { ...(store.payload.records.catalog ?? {}), [KEY]: { value, updatedAt, source: "instagram-lane:x" } };
}

function refreshFetch(answer: { status?: number; body: unknown }): { fetch: FetchLike; urls: URL[] } {
  const urls: URL[] = [];
  return {
    urls,
    fetch: async (url) => {
      urls.push(new URL(url));
      return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
    },
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "instagram-token-"));
  env = { root, gatewaySecret: "g".repeat(40), tenantId: "11111111-1111-4111-8111-111111111111" } as RuntimeEnv;
  store = await loadRuntimeSecretStore(env);
});

afterEach(async () => {
  resetInstagramTokensForTest();
  delete process.env[KEY];
  await rm(root, { recursive: true, force: true });
});

describe("when an Instagram token is renewed", () => {
  it("a week after it was written, not before", () => {
    assert.equal(instagramTokenDue(new Date(NOW - INSTAGRAM_RENEW_AFTER_MS + 60_000).toISOString(), NOW), false);
    assert.equal(instagramTokenDue(new Date(NOW - INSTAGRAM_RENEW_AFTER_MS).toISOString(), NOW), true);
    // No readable time: renew, since renewing early is harmless.
    assert.equal(instagramTokenDue(undefined, NOW), true);
  });
});

describe("renewing", () => {
  it("swaps in the new token, stamps its expiry and keeps it across a restart", async () => {
    seed("IGAA-old", new Date(NOW - 8 * 24 * 3600_000).toISOString());
    const { fetch, urls } = refreshFetch({ body: { access_token: "IGAA-new", expires_in: 5_184_000 } });
    initInstagramTokens({ env, store, fetchImpl: fetch, now: () => NOW }, { sweep: false });

    assert.equal(await ensureFreshInstagramToken("isla"), "renewed");
    assert.equal(urls[0]!.pathname, "/refresh_access_token");
    assert.equal(urls[0]!.searchParams.get("grant_type"), "ig_refresh_token");
    assert.equal(urls[0]!.searchParams.get("access_token"), "IGAA-old");
    assert.equal(process.env[KEY], "IGAA-new");
    const record = store.payload.records.catalog?.[KEY];
    assert.equal(record?.value, "IGAA-new");
    assert.equal(record?.source, `instagram-renewed:${new Date(NOW + 5_184_000_000).toISOString()}`);

    const reopened = await loadRuntimeSecretStore(env);
    assert.equal(reopened.payload.records.catalog?.[KEY]?.value, "IGAA-new");
  });

  it("leaves a token that isn't due alone, without calling Instagram", async () => {
    seed("IGAA-fresh", new Date(NOW - 3600_000).toISOString());
    const { fetch, urls } = refreshFetch({ body: {} });
    initInstagramTokens({ env, store, fetchImpl: fetch, now: () => NOW }, { sweep: false });
    assert.equal(await ensureFreshInstagramToken("isla"), "not-due");
    assert.equal(urls.length, 0);
  });

  it("keeps the old token when Instagram refuses, and never throws", async () => {
    seed("IGAA-old", new Date(NOW - 30 * 24 * 3600_000).toISOString());
    const { fetch } = refreshFetch({ status: 400, body: { error: { message: "Session has expired", code: 190 } } });
    initInstagramTokens({ env, store, fetchImpl: fetch, now: () => NOW }, { sweep: false });
    assert.equal(await ensureFreshInstagramToken("isla"), "failed");
    assert.equal(store.payload.records.catalog?.[KEY]?.value, "IGAA-old");
  });

  it("doesn't overwrite a token reconnected while the renewal was out", async () => {
    seed("IGAA-old", new Date(NOW - 8 * 24 * 3600_000).toISOString());
    const fetch: FetchLike = async () => {
      seed("IGAA-reconnected", new Date(NOW).toISOString());
      return new Response(JSON.stringify({ access_token: "IGAA-renewed-old" }));
    };
    initInstagramTokens({ env, store, fetchImpl: fetch, now: () => NOW }, { sweep: false });
    assert.equal(await ensureFreshInstagramToken("isla"), "not-due");
    assert.equal(store.payload.records.catalog?.[KEY]?.value, "IGAA-reconnected");
  });

  it("an agent with no Instagram connection has nothing to renew", async () => {
    initInstagramTokens({ env, store, now: () => NOW }, { sweep: false });
    assert.equal(await ensureFreshInstagramToken("isla"), "missing");
  });

  it("the sweep renews every agent's due token and nothing else", async () => {
    seed("IGAA-old", new Date(NOW - 8 * 24 * 3600_000).toISOString());
    store.payload.records.catalog = {
      ...store.payload.records.catalog,
      INSTAGRAM_USER_ID__ISLA: { value: "1784", updatedAt: new Date(0).toISOString() },
      FACEBOOK_PAGE_TOKEN__FIONA: { value: "EAA", updatedAt: new Date(0).toISOString() },
    };
    const { fetch, urls } = refreshFetch({ body: { access_token: "IGAA-new" } });
    initInstagramTokens({ env, store, fetchImpl: fetch, now: () => NOW }, { sweep: false });
    assert.deepEqual(await sweepInstagramTokens(), { [KEY]: "renewed" });
    assert.equal(urls.length, 1);
  });
});
