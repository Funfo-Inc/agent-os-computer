import assert from "node:assert/strict";
import { test } from "node:test";

import {
  deriveLlmProxyToken,
  parseLlmProxyToken,
  verifyLlmProxyToken,
} from "./llm-proxy-token-codec";

const KEY = "platform-proxy-secret";
const TENANT = "3f60a38e-571c-52a3-b8bd-9243edb34aee";

test("derive → verify round-trips", () => {
  const token = deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 0 });
  const verified = verifyLlmProxyToken({ signingKey: KEY, token, generation: 0 });
  assert.deepEqual(verified?.tenantId, TENANT);
});

test("token embeds the tenant id and the lpt1 prefix", () => {
  const token = deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 3 });
  assert.ok(token.startsWith(`lpt1.${TENANT}.`));
  assert.equal(parseLlmProxyToken(token)?.tenantId, TENANT);
});

test("generation bump revokes older tokens", () => {
  const token = deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 0 });
  assert.equal(verifyLlmProxyToken({ signingKey: KEY, token, generation: 1 }), null);
});

test("wrong signing key fails verification", () => {
  const token = deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 0 });
  assert.equal(verifyLlmProxyToken({ signingKey: "other-secret", token, generation: 0 }), null);
});

test("tampered tenant id fails verification", () => {
  const token = deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 0 });
  const otherTenant = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const tampered = token.replace(TENANT, otherTenant);
  assert.equal(verifyLlmProxyToken({ signingKey: KEY, token: tampered, generation: 0 }), null);
});

test("tampered mac fails verification", () => {
  const token = deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 0 });
  const flipped = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  assert.equal(verifyLlmProxyToken({ signingKey: KEY, token: flipped, generation: 0 }), null);
});

test("parse rejects malformed tokens", () => {
  assert.equal(parseLlmProxyToken(""), null);
  assert.equal(parseLlmProxyToken("lpt1.not-a-uuid.AAAA"), null);
  assert.equal(parseLlmProxyToken(`lpt2.${TENANT}.${"A".repeat(43)}`), null);
  assert.equal(parseLlmProxyToken(`lpt1.${TENANT}`), null);
  // the raw platform token must never verify as a tenant token
  assert.equal(parseLlmProxyToken(KEY), null);
});

test("derive validates inputs", () => {
  assert.throws(() => deriveLlmProxyToken({ signingKey: "", tenantId: TENANT, generation: 0 }));
  assert.throws(() => deriveLlmProxyToken({ signingKey: KEY, tenantId: "nope", generation: 0 }));
  assert.throws(() => deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: -1 }));
  assert.throws(() => deriveLlmProxyToken({ signingKey: KEY, tenantId: TENANT, generation: 1.5 }));
});
