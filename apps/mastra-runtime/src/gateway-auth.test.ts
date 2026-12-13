import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hasGatewaySecret, healthBody } from "./gateway-auth.js";

const SECRET = "s3cr3t-of-this-computer";

describe("hasGatewaySecret", () => {
  it("accepts the secret as a bearer token or as X-Mastra-Auth", () => {
    assert.equal(hasGatewaySecret({ authorization: `Bearer ${SECRET}` }, SECRET), true);
    assert.equal(hasGatewaySecret({ mastraAuth: SECRET }, SECRET), true);
    assert.equal(hasGatewaySecret({ authorization: "Bearer wrong", mastraAuth: SECRET }, SECRET), true);
  });

  it("refuses a missing, wrong or differently shaped secret", () => {
    assert.equal(hasGatewaySecret({}, SECRET), false);
    assert.equal(hasGatewaySecret({ authorization: null, mastraAuth: null }, SECRET), false);
    assert.equal(hasGatewaySecret({ authorization: "Bearer wrong" }, SECRET), false);
    assert.equal(hasGatewaySecret({ mastraAuth: `${SECRET}x` }, SECRET), false);
    assert.equal(hasGatewaySecret({ mastraAuth: SECRET.slice(0, -1) }, SECRET), false);
    // The bare secret is not a bearer header, and a bearer header is not the bare secret.
    assert.equal(hasGatewaySecret({ authorization: SECRET }, SECRET), false);
    assert.equal(hasGatewaySecret({ mastraAuth: `Bearer ${SECRET}` }, SECRET), false);
    assert.equal(hasGatewaySecret({ authorization: `bearer ${SECRET}` }, SECRET), false);
  });

  it("matches nothing when the computer has no secret", () => {
    assert.equal(hasGatewaySecret({ authorization: "Bearer ", mastraAuth: "" }, ""), false);
    assert.equal(hasGatewaySecret({}, ""), false);
  });
});

describe("healthBody", () => {
  const detail = {
    tenantId: "11111111-2222-4333-8444-555555555555",
    uptime: 12.5,
    agents: ["leader", "private-assistant"],
    commandSandbox: "active",
  };

  it("tells a caller without the secret only that the server answers", () => {
    const body = healthBody(detail, false);
    assert.deepEqual(body, { ok: true });
    const text = JSON.stringify(body);
    assert.ok(!text.includes(detail.tenantId));
    assert.ok(!text.includes("private-assistant"));
    assert.ok(!text.includes("commandSandbox"));
  });

  it("gives the control plane the tenant, the agents and the sandbox state", () => {
    assert.deepEqual(healthBody(detail, true), { ok: true, svc: "mastra-runtime", ...detail });
  });
});
