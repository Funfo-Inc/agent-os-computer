import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

// `channel-inbound` pulls in server-only modules (supabase server helper, R2
// client). Stub the `server-only` guard the same way the repo's probe scripts
// and other server-module tests do, so it is importable under `node --test`.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

// `serverEnv()` is built once per process from these, so they go in before
// the module under test is imported (dynamically, below). Placeholders only:
// nothing here reaches the network.
for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
  APP_URL: "https://agent-os.test",
  ATTACHMENT_PROXY_SECRET: "proxy-secret",
})) {
  process.env[key] ||= value;
}

const CLAIMS = { objectId: "obj-1", ownerUserId: "owner-1", tenantId: "tenant-1" };

describe("channelInboundModelUrl", () => {
  it("mints the web lane's signed attachment URL, bound to the row's owner, for a year", async () => {
    const { channelInboundModelUrl, CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS } = await import(
      "./channel-inbound"
    );
    const { verifyAttachmentProxyUrl } = await import("@/lib/r2/attachment-proxy");

    const before = Math.floor(Date.now() / 1000);
    const url = channelInboundModelUrl(CLAIMS);
    assert.ok(url, "the proxy is configured, so a URL is minted");

    const parsed = new URL(url);
    assert.equal(`${parsed.origin}${parsed.pathname}`, "https://agent-os.test/api/attachments/obj-1");
    assert.equal(parsed.searchParams.get("u"), "owner-1", "the owner, not the sender");
    assert.equal(parsed.searchParams.get("t"), "tenant-1");
    const exp = Number(parsed.searchParams.get("exp"));
    assert.ok(
      exp >= before + CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS - 5 &&
        exp <= before + CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS + 5,
      `expires in ${exp - before}s, wanted about ${CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS}s`,
    );
    assert.ok(
      CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS > 60 * 24 * 60 * 60,
      "longer than the web lane's 60 days: channel threads replay old pictures for far longer",
    );

    // The attachments route must accept it as-is.
    const verified = verifyAttachmentProxyUrl({
      objectId: "obj-1",
      searchParams: parsed.searchParams,
    });
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.claims.objectId, "obj-1");
      assert.equal(verified.claims.userId, "owner-1");
      assert.equal(verified.claims.tenantId, "tenant-1");
    }
  });

  it("mints nothing for an app URL a provider could not reach", async () => {
    // Local dev: OpenAI's downloader cannot fetch localhost, so the runtime
    // must fall back to inlining a capped copy rather than hand over a URL
    // that will fail the turn.
    const { channelInboundModelUrl } = await import("./channel-inbound");
    assert.equal(channelInboundModelUrl(CLAIMS, "http://localhost:3000"), null);
    assert.equal(channelInboundModelUrl(CLAIMS, null), null);
  });
});
