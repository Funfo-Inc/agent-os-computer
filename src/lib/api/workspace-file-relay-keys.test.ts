import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  WORKSPACE_FILE_RELAY_PREFIX,
  relayKeyWithinScope,
  workspaceFileDeliveryFor,
  workspaceFileRelayFinalKey,
  workspaceFileRelayScope,
  workspaceFileRelayTempKey,
} from "./workspace-file-relay-keys";

function headers(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

describe("relayKeyWithinScope", () => {
  const scope = workspaceFileRelayScope("t1", "a", "f.pdf");
  const other = workspaceFileRelayScope("t1", "a", "g.pdf");
  const md5 = "daa20efd9026c49aeda86da2e34de073";

  it("accepts the served key of the same scope only", () => {
    assert.equal(relayKeyWithinScope(workspaceFileRelayFinalKey(scope, md5), scope), true);
    assert.equal(relayKeyWithinScope(workspaceFileRelayFinalKey(other, md5), scope), false);
  });

  it("rejects staging keys, nested keys and prefix look-alikes", () => {
    assert.equal(relayKeyWithinScope(workspaceFileRelayTempKey(scope, "n"), scope), false);
    assert.equal(relayKeyWithinScope(`${scope}/deadbeef`, scope), false);
    assert.equal(relayKeyWithinScope(`${scope}/${"a".repeat(32)}/x`, scope), false);
    assert.equal(relayKeyWithinScope(`${scope}x/${"a".repeat(32)}`, scope), false);
    assert.equal(relayKeyWithinScope(`${scope}/${"A".repeat(32)}`, scope), false);
    assert.equal(relayKeyWithinScope("", scope), false);
  });
});

describe("workspace file relay keys", () => {
  it("scopes by tenant, agent and a stable hash of the path", () => {
    const a = workspaceFileRelayScope("t1", "browser-1", "users/x/outputs/請求書.pdf");
    const b = workspaceFileRelayScope("t1", "browser-1", "users/x/outputs/請求書.pdf");
    const c = workspaceFileRelayScope("t1", "browser-1", "users/x/outputs/other.pdf");
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.ok(a.startsWith(`${WORKSPACE_FILE_RELAY_PREFIX}t1/browser-1/`));
    assert.match(a, /\/[0-9a-f]{32}$/);
    // Non-ASCII never leaks into the key: the path is hashed, not embedded.
    assert.doesNotMatch(a, /[^\x21-\x7e]/);
  });

  it("derives staging and served keys under the scope", () => {
    const scope = workspaceFileRelayScope("t1", "a", "f.pdf");
    assert.equal(workspaceFileRelayTempKey(scope, "nonce-1"), `${scope}/tmp-nonce-1`);
    assert.equal(
      workspaceFileRelayFinalKey(scope, "DAA20EFD9026C49AEDA86DA2E34DE073"),
      `${scope}/daa20efd9026c49aeda86da2e34de073`,
    );
  });
});

describe("workspaceFileDeliveryFor", () => {
  it("redirects navigations and no-cors subresource loads", () => {
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "navigate" }), null), "redirect");
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "no-cors" }), null), "redirect");
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "Navigate" }), null), "redirect");
  });

  it("streams fetch() callers and browsers that send no fetch metadata", () => {
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "cors" }), null), "stream");
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "same-origin" }), null), "stream");
    assert.equal(workspaceFileDeliveryFor(headers({}), null), "stream");
  });

  it("honours an explicit override and ignores junk", () => {
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "cors" }), "redirect"), "redirect");
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "navigate" }), "stream"), "stream");
    assert.equal(workspaceFileDeliveryFor(headers({ "sec-fetch-mode": "navigate" }), "bogus"), "redirect");
  });
});
