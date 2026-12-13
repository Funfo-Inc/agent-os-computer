import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import { clearStagedAuth, pickSfAuthUrl } from "./sf-cli.js";

// The per-agent Salesforce credential is a two-package contract: the control
// plane WRITES `SFDX_AUTH_URL__<SLUG>` into the runtime secret store
// (`agentScopedRuntimeSecretKey`, src/lib/api/runtime-secret-keys.ts) and this
// tool READS it. The literal name below is the contract — the control plane's
// own test pins the same string from its side.
const SLUG = "salesforce-a1b2c3";
const SCOPED = "SFDX_AUTH_URL__SALESFORCE_A1B2C3";
const AGENT_URL = "force://PlatformCLI::agentRefresh@agent.my.salesforce.com";
const WORKSPACE_URL = "force://PlatformCLI::workspaceRefresh@shared.my.salesforce.com";

describe("pickSfAuthUrl", () => {
  it("prefers the org connected to this agent over the workspace fallback", () => {
    assert.equal(agentScopedSecretKey("SFDX_AUTH_URL", SLUG), SCOPED);
    assert.deepEqual(
      pickSfAuthUrl({ [SCOPED]: AGENT_URL, SFDX_AUTH_URL: WORKSPACE_URL }, SLUG),
      { authUrl: AGENT_URL, source: "agent" },
    );
  });

  it("falls back to the workspace credential when the agent has none", () => {
    assert.deepEqual(pickSfAuthUrl({ SFDX_AUTH_URL: WORKSPACE_URL }, SLUG), {
      authUrl: WORKSPACE_URL,
      source: "workspace",
    });
    // A non-agent caller still resolves the workspace credential.
    assert.deepEqual(pickSfAuthUrl({ SFDX_AUTH_URL: WORKSPACE_URL }, null), {
      authUrl: WORKSPACE_URL,
      source: "workspace",
    });
  });

  it("ignores a blank per-agent value instead of failing closed on it", () => {
    // Some paths store a cleared value as an empty string; treating it as set
    // would strand an agent that still has a working workspace credential.
    assert.deepEqual(
      pickSfAuthUrl({ [SCOPED]: "   ", SFDX_AUTH_URL: WORKSPACE_URL }, SLUG),
      { authUrl: WORKSPACE_URL, source: "workspace" },
    );
  });

  it("returns null when neither is set", () => {
    assert.equal(pickSfAuthUrl({}, SLUG), null);
  });
});

describe("clearStagedAuth", () => {
  it("removes the staged credential AND the CLI's own org auth", () => {
    // The whole point of the sweep: `.sf`/`.sfdx` hold the CLI's copy of the
    // refresh token, so deleting `authurl` alone would leave the agent signed
    // in to an org whose connection was removed.
    const home = mkdtempSync(join(tmpdir(), "sf-home-"));
    writeFileSync(join(home, "authurl"), AGENT_URL);
    writeFileSync(join(home, ".auth-applied"), "");
    mkdirSync(join(home, ".sf"));
    writeFileSync(join(home, ".sf", "alias.json"), "{}");
    mkdirSync(join(home, ".sfdx"));
    writeFileSync(join(home, ".sfdx", "org.json"), "{}");

    return clearStagedAuth(home).then(() => {
      for (const entry of ["authurl", ".auth-applied", ".sf", ".sfdx"]) {
        assert.equal(existsSync(join(home, entry)), false, `${entry} survived the sweep`);
      }
      // The home itself stays — the wrapper's HOME for the next connection.
      assert.equal(existsSync(home), true);
    });
  });

  it("is a no-op on a home that was never created", async () => {
    const home = join(mkdtempSync(join(tmpdir(), "sf-home-")), "never-made");
    await clearStagedAuth(home);
    assert.equal(existsSync(home), false);
  });
});
