import assert from "node:assert/strict";
import { test } from "node:test";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  normalizeSfdxAuthUrl,
  SALESFORCE_SWEEP_MARKER,
  salesforceSweepScript,
} from "@/lib/connections/salesforce-auth-parse";

// The `salesforce` lane's control-plane half (salesforce-auth.ts) writes
// `SFDX_AUTH_URL__<SLUG>`; the runtime's `pickSfAuthUrl`
// (apps/mastra-runtime/src/tools/sf-cli.ts) reads the same name via
// `agentScopedSecretKey`. This pins the write-side name so the pair can't
// drift apart silently (the exa-key test pins the shared
// PER_AGENT_RUNTIME_SECRET_KEYS list).

test("the per-agent auth-url key name matches what the runtime reads", () => {
  assert.equal(
    agentScopedRuntimeSecretKey("SFDX_AUTH_URL", "salesforce-abc123"),
    "SFDX_AUTH_URL__SALESFORCE_ABC123",
  );
});

test("a pasted auth URL survives the ways people actually paste it", () => {
  const url = "force://PlatformCLI::example-refresh-token@myorg.my.salesforce.com";
  assert.equal(normalizeSfdxAuthUrl(url), url);
  assert.equal(normalizeSfdxAuthUrl(`  ${url}\n`), url);
});

test("anything that isn't a force:// auth URL is rejected rather than stored", () => {
  assert.equal(normalizeSfdxAuthUrl(""), null);
  assert.equal(normalizeSfdxAuthUrl("   "), null);
  // An access token, a login URL, or a bare instance host: all mistakes the
  // connect card should catch before anything is written.
  assert.equal(normalizeSfdxAuthUrl("00D5f000000abcd!AQ4AQFA..."), null);
  assert.equal(normalizeSfdxAuthUrl("https://login.salesforce.com"), null);
  assert.equal(normalizeSfdxAuthUrl("myorg.my.salesforce.com"), null);
  // Missing the @instance half.
  assert.equal(normalizeSfdxAuthUrl("force://PlatformCLI::token"), null);
  // Whitespace inside means it isn't one pasted URL.
  assert.equal(
    normalizeSfdxAuthUrl("force://a:b:c@host and some words"),
    null,
  );
});

// Disconnect has to revoke, not just forget: the auth URL embeds a long-lived
// refresh token, and once the wrapper has signed in, the CLI keeps its own copy
// under `.sf`/`.sfdx`. These pin the parts of the sweep that make removal real.

test("the disconnect sweep logs the CLI out and deletes the agent's Salesforce home", () => {
  const script = salesforceSweepScript("salesforce-abc123");
  assert.match(script, /SF_HOME="\$ROOT\/agents\/salesforce-abc123\/\.config\/sf"/);
  // Revoked at Salesforce where possible, then removed locally regardless.
  assert.match(script, /org logout --all --no-prompt/);
  assert.match(script, /rm -rf "\$SF_HOME"/);
  // The marker is what the caller checks, and it must not be printed when the
  // home survived — a "disconnected" card over a still-authenticated CLI is the
  // exact failure this guards.
  assert.match(script, new RegExp(`echo ${SALESFORCE_SWEEP_MARKER}$`));
  assert.match(script, /if \[ -e "\$SF_HOME" \]; then\n {2}echo "SF_DISCONNECT_RESIDUE" >&2\n {2}exit 1/);
});

test("a slug outside the slug alphabet never reaches the shell", () => {
  // The slug is interpolated into the script, so this is the last line of
  // defense behind the DB resolution the route skeleton already did.
  for (const slug of ["a; rm -rf /", "../../etc", "$(whoami)", "", "-leading-dash"]) {
    assert.throws(() => salesforceSweepScript(slug), /invalid agent slug/);
  }
});
