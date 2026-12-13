import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { isLocalEdition, localOwnerEmail, localRuntimeTarget } from "./local-edition";
import { canCreateWorkspace } from "./workspace-creation";

const NAMES = [
  "RUNTIME_VM_PROVIDER",
  "LOCAL_RUNTIME_TENANT_ID",
  "LOCAL_RUNTIME_URL",
  "LOCAL_RUNTIME_SECRET",
  "LOCAL_OWNER_EMAIL",
] as const;
const saved: Partial<Record<(typeof NAMES)[number], string | undefined>> = {};

beforeEach(() => {
  for (const name of NAMES) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
});
afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

function setLocal(overrides: Partial<Record<(typeof NAMES)[number], string>> = {}) {
  Object.assign(process.env, {
    RUNTIME_VM_PROVIDER: "local",
    LOCAL_RUNTIME_TENANT_ID: "476b266e-6c96-4c26-9092-697533d0c03c",
    LOCAL_RUNTIME_URL: "http://127.0.0.1:8181/",
    LOCAL_RUNTIME_SECRET: "s3cret",
    ...overrides,
  });
}

test("the cloud is not a local edition, and has no local agent computer", () => {
  assert.equal(isLocalEdition(), false);
  assert.equal(localRuntimeTarget(), null);

  // The local settings alone do not make it one: the provider decides.
  setLocal({ RUNTIME_VM_PROVIDER: "cloud" });
  assert.equal(isLocalEdition(), false);
  assert.equal(localRuntimeTarget(), null);
});

test("a local edition reads where its agent computer runs, without a trailing slash", () => {
  setLocal();
  assert.equal(isLocalEdition(), true);
  assert.deepEqual(localRuntimeTarget(), {
    tenantId: "476b266e-6c96-4c26-9092-697533d0c03c",
    url: "http://127.0.0.1:8181",
    secret: "s3cret",
  });
});

test("a local edition missing any of the three settings has no agent computer to record", () => {
  for (const missing of ["LOCAL_RUNTIME_TENANT_ID", "LOCAL_RUNTIME_URL", "LOCAL_RUNTIME_SECRET"] as const) {
    setLocal();
    delete process.env[missing];
    assert.equal(localRuntimeTarget(), null, `${missing} missing`);
  }
  setLocal({ LOCAL_RUNTIME_SECRET: "   " });
  assert.equal(localRuntimeTarget(), null, "a blank secret");
});

test("the local owner has a default address, and a set one is lowercased", () => {
  assert.equal(localOwnerEmail(), "owner@agent-os.local");
  process.env.LOCAL_OWNER_EMAIL = "  Wei@Example.COM ";
  assert.equal(localOwnerEmail(), "wei@example.com");
});

test("anyone may create the agent computer on a local edition; the cloud keeps its short list", () => {
  assert.equal(canCreateWorkspace("someone@example.com"), false);
  assert.equal(canCreateWorkspace(null), false);
  setLocal();
  assert.equal(canCreateWorkspace("someone@example.com"), true);
  assert.equal(canCreateWorkspace(null), true);
});
