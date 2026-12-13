import assert from "node:assert/strict";
import { test } from "node:test";

import {
  googleAdsClientProjectNumber,
  parseGoogleAdsClient,
  pastedGoogleProjectId,
} from "./google-ads-client-parse";

const ID = "251058045443-4s44fgo14soa11rbdb40oeegjh5h691v.apps.googleusercontent.com";
const SECRET = "GOCSPX-abcdefghijklmnopqrstuvwxyz0123";

test("a well-formed id + secret pair parses, trimmed", () => {
  const parsed = parseGoogleAdsClient({ clientId: `  ${ID} `, clientSecret: `${SECRET}\n` });
  assert.deepEqual(parsed, { ok: true, clientId: ID, clientSecret: SECRET });
});

test("the downloaded client JSON pasted into either field is accepted", () => {
  const json = JSON.stringify({ web: { client_id: ID, client_secret: SECRET, project_id: "x" } });
  assert.deepEqual(parseGoogleAdsClient({ clientId: json, clientSecret: "" }), {
    ok: true,
    clientId: ID,
    clientSecret: SECRET,
  });
  assert.deepEqual(parseGoogleAdsClient({ clientId: "", clientSecret: json }), {
    ok: true,
    clientId: ID,
    clientSecret: SECRET,
  });
});

test("a bare project number is called out specifically", () => {
  const parsed = parseGoogleAdsClient({ clientId: "251058045443", clientSecret: SECRET });
  assert.equal(parsed.ok, false);
  assert.match((parsed as { error: string }).error, /project number/);
});

test("the wrong shape, an empty secret, and a secret with whitespace are rejected", () => {
  assert.equal(parseGoogleAdsClient({ clientId: "my-project-id", clientSecret: SECRET }).ok, false);
  assert.equal(parseGoogleAdsClient({ clientId: ID, clientSecret: "" }).ok, false);
  assert.equal(parseGoogleAdsClient({ clientId: ID, clientSecret: "GOCSPX abc def ghi jkl" }).ok, false);
  assert.equal(parseGoogleAdsClient({ clientId: ID, clientSecret: "short" }).ok, false);
});

test("the project number is read off the client id", () => {
  assert.equal(googleAdsClientProjectNumber(ID), "251058045443");
  assert.equal(googleAdsClientProjectNumber("nonsense"), null);
});

// The JSON download names its Cloud project. It is offered as a name for the
// saved project (docs/integrations/google-own-app.md, "Names"), never used to
// sign in.

test("a JSON download's project id comes along with the keys, in each shape Google writes", () => {
  for (const wrap of [
    (keys: object) => ({ web: keys }),
    (keys: object) => ({ installed: keys }),
    (keys: object) => keys,
  ]) {
    const json = JSON.stringify(wrap({ client_id: ID, project_id: "tokyo-rain-123", client_secret: SECRET }));
    assert.deepEqual(parseGoogleAdsClient({ clientId: json, clientSecret: "" }), {
      ok: true,
      clientId: ID,
      clientSecret: SECRET,
      projectId: "tokyo-rain-123",
    });
    assert.equal(pastedGoogleProjectId({ clientId: "", clientSecret: json }), "tokyo-rain-123");
  }
});

test("the two values pasted one by one carry no project id", () => {
  const parsed = parseGoogleAdsClient({ clientId: ID, clientSecret: SECRET });
  assert.ok(parsed.ok && !("projectId" in parsed));
  assert.equal(pastedGoogleProjectId({ clientId: ID, clientSecret: SECRET }), null);
  assert.equal(pastedGoogleProjectId({ clientId: "", clientSecret: "" }), null);
});

test("the project id is read while the keys are still incomplete, and a file with none gives none", () => {
  // Pasted before the secret: the name can be suggested at once.
  const noSecret = JSON.stringify({ installed: { client_id: ID, project_id: "acme-workspace-481203" } });
  assert.equal(pastedGoogleProjectId({ clientId: noSecret, clientSecret: "" }), "acme-workspace-481203");
  assert.equal(parseGoogleAdsClient({ clientId: noSecret, clientSecret: "" }).ok, false);
  const noProject = JSON.stringify({ web: { client_id: ID, client_secret: SECRET } });
  assert.equal(pastedGoogleProjectId({ clientId: noProject, clientSecret: "" }), null);
  assert.equal(pastedGoogleProjectId({ clientId: "{ not json", clientSecret: "" }), null);
});

test("only something shaped like a Cloud project id is taken as one", () => {
  const from = (projectId: unknown) =>
    pastedGoogleProjectId({
      clientId: JSON.stringify({ web: { client_id: ID, client_secret: SECRET, project_id: projectId } }),
      clientSecret: "",
    });
  // Google's rule: 6 to 30 lowercase letters, digits or hyphens, a letter first, no hyphen last.
  assert.equal(from("my-app"), "my-app");
  assert.equal(from("  sam-google-481203  "), "sam-google-481203");
  assert.equal(from("a".repeat(30)), "a".repeat(30));
  // An old project under an organization's domain.
  assert.equal(from("example.com:my-app"), "example.com:my-app");
  for (const bad of [
    "x",
    "short",
    "a".repeat(31),
    "My-Project",
    "1st-project",
    "ends-with-",
    "has space here",
    "<img src=x onerror=alert(1)>",
    "line\nbreak-123",
    "",
    251058045443,
    null,
    { nested: "my-project" },
    ["my-project"],
  ]) {
    assert.equal(from(bad), null, JSON.stringify(bad));
  }
});

test("keys that are not text in a pasted file are refused, not read", () => {
  const json = JSON.stringify({ web: { client_id: 251058045443, client_secret: SECRET } });
  assert.equal(parseGoogleAdsClient({ clientId: json, clientSecret: "" }).ok, false);
});
