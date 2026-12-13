import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import {
  clearStagedAwsAuth,
  invalidAwsCredentialField,
  pickAwsCredentials,
  renderAwsFiles,
} from "./aws-cli.js";

// The per-agent AWS credential is a two-package contract: the control plane
// WRITES `AWS_ACCESS_KEY_ID__<SLUG>` (and friends) into the runtime secret
// store (`agentScopedRuntimeSecretKey`, src/lib/api/runtime-secret-keys.ts) and
// this tool READS them. The literal names below are the contract.
const SLUG = "aws-a1b2c3";
const SCOPED_ID = "AWS_ACCESS_KEY_ID__AWS_A1B2C3";
const SCOPED_SECRET = "AWS_SECRET_ACCESS_KEY__AWS_A1B2C3";
const SCOPED_REGION = "AWS_DEFAULT_REGION__AWS_A1B2C3";
const AGENT_ID = "AKIAAGENTAGENTAGENT1";
const AGENT_SECRET = "agentSecretagentSecretagentSecret/+=0123";
const WS_ID = "AKIAWORKSPACEWORKSP1";
const WS_SECRET = "workspaceSecretworkspaceSecretworkspace1";

describe("pickAwsCredentials", () => {
  it("prefers the key pair connected to this agent over the workspace fallback", () => {
    assert.equal(agentScopedSecretKey("AWS_ACCESS_KEY_ID", SLUG), SCOPED_ID);
    assert.equal(agentScopedSecretKey("AWS_SECRET_ACCESS_KEY", SLUG), SCOPED_SECRET);
    assert.equal(agentScopedSecretKey("AWS_DEFAULT_REGION", SLUG), SCOPED_REGION);
    assert.deepEqual(
      pickAwsCredentials(
        {
          [SCOPED_ID]: AGENT_ID,
          [SCOPED_SECRET]: AGENT_SECRET,
          [SCOPED_REGION]: "ap-northeast-1",
          AWS_ACCESS_KEY_ID: WS_ID,
          AWS_SECRET_ACCESS_KEY: WS_SECRET,
          AWS_DEFAULT_REGION: "us-east-1",
        },
        SLUG,
      ),
      {
        accessKeyId: AGENT_ID,
        secretAccessKey: AGENT_SECRET,
        region: "ap-northeast-1",
        source: "agent",
      },
    );
  });

  it("never mixes half an agent pair with the workspace pair", () => {
    // An agent id without its secret must not borrow the workspace secret —
    // that pairing authenticates as nobody (or worse, as someone unexpected).
    assert.deepEqual(
      pickAwsCredentials(
        { [SCOPED_ID]: AGENT_ID, AWS_ACCESS_KEY_ID: WS_ID, AWS_SECRET_ACCESS_KEY: WS_SECRET },
        SLUG,
      ),
      { accessKeyId: WS_ID, secretAccessKey: WS_SECRET, region: null, source: "workspace" },
    );
  });

  it("falls back to the workspace region when the agent sets none", () => {
    assert.equal(
      pickAwsCredentials(
        { [SCOPED_ID]: AGENT_ID, [SCOPED_SECRET]: AGENT_SECRET, AWS_DEFAULT_REGION: "eu-west-1" },
        SLUG,
      )?.region,
      "eu-west-1",
    );
  });

  it("ignores blank values and returns null when nothing is set", () => {
    assert.equal(pickAwsCredentials({ [SCOPED_ID]: "  ", [SCOPED_SECRET]: " " }, SLUG), null);
    assert.equal(pickAwsCredentials({}, null), null);
  });
});

describe("invalidAwsCredentialField", () => {
  const ok = {
    accessKeyId: AGENT_ID,
    secretAccessKey: AGENT_SECRET,
    region: "us-gov-west-1",
    source: "agent" as const,
  };
  it("accepts a well-formed credential, with or without a region", () => {
    assert.equal(invalidAwsCredentialField(ok), null);
    assert.equal(invalidAwsCredentialField({ ...ok, region: null }), null);
  });
  it("names the malformed field", () => {
    assert.equal(invalidAwsCredentialField({ ...ok, accessKeyId: "akia lower" }), "access key id");
    assert.equal(invalidAwsCredentialField({ ...ok, secretAccessKey: "has space" }), "secret access key");
    assert.equal(invalidAwsCredentialField({ ...ok, region: "Tokyo" }), "region");
  });
});

describe("renderAwsFiles", () => {
  it("writes the default profile and omits an unset region", () => {
    const files = renderAwsFiles({
      accessKeyId: AGENT_ID,
      secretAccessKey: AGENT_SECRET,
      region: null,
      source: "agent",
    });
    assert.match(files.credentials, /^\[default\]\naws_access_key_id = AKIA/);
    assert.match(files.credentials, /aws_secret_access_key = agentSecret/);
    assert.equal(files.config, "[default]\noutput = json\n");
  });
});

describe("clearStagedAwsAuth", () => {
  it("removes the staged files AND the CLI's own caches", async () => {
    const home = mkdtempSync(join(tmpdir(), "aws-home-"));
    writeFileSync(join(home, "credentials"), "x");
    writeFileSync(join(home, "config"), "x");
    mkdirSync(join(home, ".aws", "cli", "cache"), { recursive: true });
    writeFileSync(join(home, ".aws", "cli", "cache", "role.json"), "{}");

    await clearStagedAwsAuth(home);
    for (const entry of ["credentials", "config", ".aws"]) {
      assert.equal(existsSync(join(home, entry)), false, `${entry} survived the sweep`);
    }
    assert.equal(existsSync(home), true);
  });

  it("is a no-op on a home that was never created", async () => {
    const home = join(mkdtempSync(join(tmpdir(), "aws-home-")), "never-made");
    await clearStagedAwsAuth(home);
    assert.equal(existsSync(home), false);
  });
});
