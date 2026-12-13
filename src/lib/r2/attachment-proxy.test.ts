import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

// `serverEnv()` is built once per process; the signing secret has to be in
// place before the module under test is imported (dynamically, below).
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

// Loaded in `before`: the test files are compiled as CommonJS, where a
// top-level await is not available.
let mod: typeof import("./attachment-proxy");
before(async () => {
  mod = await import("./attachment-proxy");
});

const CLAIMS = { objectId: "obj-1", userId: "user-1", tenantId: "tenant-1" };

function mint(): string {
  const signed = mod.signAttachmentProxyUrl({ appUrl: "https://agent-os.test", claims: CLAIMS });
  assert.ok(signed, "the proxy secret is configured in this test");
  return signed.url;
}

describe("attachment variants", () => {
  it("defaults to the model variant, for URLs minted before variants existed too", () => {
    const url = new URL(mint());
    assert.equal(url.searchParams.has("variant"), false, "no variant is stamped by default");
    assert.equal(mod.readAttachmentVariant(url.searchParams), "model");
    assert.equal(mod.readAttachmentVariant(new URLSearchParams("variant=bogus")), "model");
  });

  it("asks for the original with a param the signature does not cover", () => {
    const model = mint();
    const original = mod.withAttachmentVariant(model, "original");
    const parsed = new URL(original);
    assert.equal(parsed.searchParams.get("variant"), "original");
    assert.equal(mod.readAttachmentVariant(parsed.searchParams), "original");

    // Same claims, same signature: the route accepts both URLs alike.
    for (const candidate of [model, original]) {
      const verified = mod.verifyAttachmentProxyUrl({
        objectId: CLAIMS.objectId,
        searchParams: new URL(candidate).searchParams,
      });
      assert.equal(verified.ok, true, candidate);
    }
    assert.equal(new URL(model).searchParams.get("sig"), parsed.searchParams.get("sig"));
  });

  it("round-trips back to the model variant", () => {
    const original = mod.withAttachmentVariant(mint(), "original");
    const back = new URL(mod.withAttachmentVariant(original, "model"));
    assert.equal(back.searchParams.has("variant"), false);
    assert.equal(mod.readAttachmentVariant(back.searchParams), "model");
  });
});
