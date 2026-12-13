import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, before, describe, it } from "node:test";

// `workspace-file-relay` imports the R2 client, a server-only module. Stub the
// guard the way the repo's other server-module tests do; nothing here touches
// R2.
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
})) {
  process.env[key] ||= value;
}

type RelayModule = typeof import("./workspace-file-relay");
let relay: RelayModule;

const EDITION_KEYS = ["RUNTIME_VM_PROVIDER", "NEXT_PUBLIC_AGENT_OS_EDITION"] as const;
const saved = Object.fromEntries(EDITION_KEYS.map((key) => [key, process.env[key]]));

before(async () => {
  delete process.env.WORKSPACE_FILE_RELAY;
  for (const key of EDITION_KEYS) delete process.env[key];
  relay = await import("./workspace-file-relay");
});

afterEach(() => {
  for (const key of EDITION_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("workspaceFileRelayEnabled", () => {
  it("relays in the cloud unless it is switched off", () => {
    assert.equal(relay.workspaceFileRelayEnabled(), true);
  });

  // The local file store is plain http, and the agent computer uploads only
  // to https: every relay there failed and fell back to the API read.
  it("never relays in the local edition", () => {
    process.env.RUNTIME_VM_PROVIDER = "local";
    assert.equal(relay.workspaceFileRelayEnabled(), false);
  });

  it("reads the edition the build wrote too", () => {
    process.env.NEXT_PUBLIC_AGENT_OS_EDITION = "local";
    assert.equal(relay.workspaceFileRelayEnabled(), false);
  });
});
