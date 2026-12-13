import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  decideRuntimeAuth,
  decisionAuthorizes,
  parseGlobalSecretMode,
  secretsMatch,
} from "./runtime-auth-decision";

const TENANT = "tenant-secret-aaaaaaaaaaaaaaaaaaaa";
const GLOBAL = "platform-secret-bbbbbbbbbbbbbbbbbbbb";

describe("parseGlobalSecretMode", () => {
  it("defaults to enforce so a missing variable fails closed", () => {
    assert.equal(parseGlobalSecretMode(undefined), "enforce");
    assert.equal(parseGlobalSecretMode(""), "enforce");
  });

  it("only the exact word turns observation on — a typo must not open the door", () => {
    assert.equal(parseGlobalSecretMode("observe"), "observe");
    assert.equal(parseGlobalSecretMode("  OBSERVE  "), "observe");
    assert.equal(parseGlobalSecretMode("observer"), "enforce");
    assert.equal(parseGlobalSecretMode("true"), "enforce");
    assert.equal(parseGlobalSecretMode("1"), "enforce");
  });
});

describe("secretsMatch", () => {
  it("matches equal secrets and rejects different ones", () => {
    assert.equal(secretsMatch(TENANT, TENANT), true);
    assert.equal(secretsMatch(TENANT, GLOBAL), false);
  });

  it("treats empty and nullish as no-match rather than a wildcard", () => {
    assert.equal(secretsMatch(null, null), false);
    assert.equal(secretsMatch("", ""), false);
    assert.equal(secretsMatch(undefined, TENANT), false);
    assert.equal(secretsMatch(TENANT, ""), false);
  });

  it("does not throw when the two differ in length", () => {
    assert.doesNotThrow(() => secretsMatch("short", GLOBAL));
    assert.equal(secretsMatch("short", GLOBAL), false);
  });
});

describe("decideRuntimeAuth", () => {
  const base = { globalSecret: GLOBAL, mode: "enforce" as const };

  it("authorizes a runtime presenting its own tenant secret", () => {
    const decision = decideRuntimeAuth({
      ...base,
      presented: TENANT,
      expectedTenantSecret: TENANT,
    });
    assert.equal(decision, "tenant");
    assert.equal(decisionAuthorizes(decision), true);
  });

  // The regression this whole change exists for: one string used to mint
  // Gmail/Drive/GitHub/accounting credentials for ANY tenant.
  it("refuses the platform-wide secret on a tenant-scoped route", () => {
    const decision = decideRuntimeAuth({
      ...base,
      presented: GLOBAL,
      expectedTenantSecret: TENANT,
    });
    assert.equal(decision, "global-denied");
    assert.equal(decisionAuthorizes(decision), false);
  });

  it("refuses the platform-wide secret even when no tenant secret is on file", () => {
    assert.equal(
      decideRuntimeAuth({ ...base, presented: GLOBAL, expectedTenantSecret: null }),
      "global-denied",
    );
  });

  it("allows the platform-wide secret in observe mode, but reports it distinctly", () => {
    const decision = decideRuntimeAuth({
      ...base,
      mode: "observe",
      presented: GLOBAL,
      expectedTenantSecret: TENANT,
    });
    assert.equal(decision, "global-observed");
    assert.equal(decisionAuthorizes(decision), true);
  });

  it("attributes a request to the tenant when both secrets are the same value", () => {
    // Order matters: checking the global first would log a legitimate
    // tenant's own call as a skeleton-key use.
    assert.equal(
      decideRuntimeAuth({ ...base, presented: GLOBAL, expectedTenantSecret: GLOBAL }),
      "tenant",
    );
  });

  it("denies one tenant's secret presented against another tenant", () => {
    assert.equal(
      decideRuntimeAuth({
        ...base,
        presented: "some-other-tenants-secret-cccccccc",
        expectedTenantSecret: TENANT,
      }),
      "deny",
    );
  });

  it("denies a missing secret", () => {
    assert.equal(
      decideRuntimeAuth({ ...base, presented: null, expectedTenantSecret: TENANT }),
      "deny",
    );
  });

  it("denies everything when no secret is configured at all", () => {
    // An unset global must never make an empty presented value succeed.
    assert.equal(
      decideRuntimeAuth({
        presented: "",
        expectedTenantSecret: null,
        globalSecret: null,
        mode: "enforce",
      }),
      "deny",
    );
  });
});
