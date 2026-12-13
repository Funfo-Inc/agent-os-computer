import assert from "node:assert/strict";
import test from "node:test";

import {
  GOOGLE_ADS_API,
  GOOGLE_ANALYTICS_APIS,
  GOOGLE_OWN_APP_LINKS,
  GOOGLE_WORKSPACE_APIS,
  enableGoogleApisUrl,
  googleAdsApiPageUrl,
  googleApisForScopes,
  googleAppIsNamed,
  googleAppLabel,
  googleLaneApis,
  googleProjectNumber,
  saysApiIsOff,
} from "./google-own-app";
import { GWS_OWN_APP, GWS_SCOPE_SETS, storedGwsIssuer } from "./gws-scope";
import { translate } from "../i18n/translate";

const SCOPE = "https://www.googleapis.com/auth/";

test("every scope the gws lane asks for has an API to turn on", () => {
  // A new scope in a preset means a new API in the guide and the check.
  const covered = new Set(GOOGLE_WORKSPACE_APIS.flatMap((api) => api.scopes));
  for (const [preset, scopes] of Object.entries(GWS_SCOPE_SETS)) {
    for (const scope of scopes) {
      if (!scope.startsWith(SCOPE)) continue; // openid, email: no API to turn on
      assert.ok(covered.has(scope.slice(SCOPE.length)), `${preset}: ${scope}`);
    }
  }
});

test("a sign-in is checked for the APIs its own scopes need, and no others", () => {
  const names = (scopes: readonly string[]) => googleApisForScopes(scopes).map((api) => api.service);
  assert.deepEqual(names(GWS_SCOPE_SETS.sheets), ["sheets.googleapis.com"]);
  // Gina: no Gmail, and Drive only through `drive.file`.
  const gina = names(GWS_SCOPE_SETS["calendar-docs"]);
  assert.ok(!gina.includes("gmail.googleapis.com"));
  assert.ok(gina.includes("drive.googleapis.com"));
  assert.ok(gina.includes("forms.googleapis.com"));
  // Sam: all nine.
  assert.equal(names(GWS_SCOPE_SETS.workspace).length, GOOGLE_WORKSPACE_APIS.length);
});

test("the granted scopes are read the way Google returns them, as one string", () => {
  const granted = `openid ${SCOPE}userinfo.email ${SCOPE}calendar ${SCOPE}tasks`;
  assert.deepEqual(
    googleApisForScopes(granted).map((api) => api.service),
    ["calendar-json.googleapis.com", "tasks.googleapis.com"],
  );
  assert.deepEqual(googleApisForScopes(""), []);
});

test("only Google saying an API is disabled counts as off", () => {
  const disabled = JSON.stringify({
    error: {
      code: 403,
      message: "Gmail API has not been used in project 123 before or it is disabled.",
      status: "PERMISSION_DENIED",
      details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }],
    },
  });
  assert.equal(saysApiIsOff(403, disabled), true);
  // The older error shape.
  assert.equal(saysApiIsOff(403, JSON.stringify({ error: { errors: [{ reason: "accessNotConfigured" }] } })), true);
  // The made-up file the Docs, Sheets, Slides and Forms checks ask for.
  assert.equal(saysApiIsOff(404, JSON.stringify({ error: { status: "NOT_FOUND" } })), false);
  // A scope the sign-in lacks, or an expired token, is another problem.
  assert.equal(saysApiIsOff(403, JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "insufficient scopes" } })), false);
  assert.equal(saysApiIsOff(401, disabled), false);
  assert.equal(saysApiIsOff(200, "{}"), false);
});

test("a client id names its Cloud project", () => {
  assert.equal(googleProjectNumber("123456789012-abc123def.apps.googleusercontent.com"), "123456789012");
  assert.equal(googleProjectNumber(" 123456789012-abc123def.apps.googleusercontent.com "), "123456789012");
  assert.equal(googleProjectNumber("123456789012"), null);
  assert.equal(googleProjectNumber(null), null);
});

test("the turn-on link lists the APIs, in the client's project when it is known", () => {
  assert.equal(
    enableGoogleApisUrl(["gmail.googleapis.com", "drive.googleapis.com"], "123"),
    "https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,drive.googleapis.com&project=123",
  );
  // The guide's link comes before any client exists, so Google asks which project.
  assert.ok(!GOOGLE_OWN_APP_LINKS.enableApis.includes("project="));
  for (const api of GOOGLE_WORKSPACE_APIS) assert.ok(GOOGLE_OWN_APP_LINKS.enableApis.includes(api.service), api.service);
});

test("a stored connection names its issuer, and none named means Sam's app", () => {
  assert.equal(storedGwsIssuer(GWS_OWN_APP), "own");
  assert.equal(storedGwsIssuer("calendar-docs"), "calendar-docs");
  assert.equal(storedGwsIssuer("workspace"), "workspace");
  assert.equal(storedGwsIssuer(undefined), "workspace");
  assert.equal(storedGwsIssuer("something-else"), "workspace");
});

test("Explorer access is applied for on the Google Ads API Overview page, not the API's generic page", () => {
  // developers.google.com/google-ads/api/docs/access-levels: "Navigate to the
  // Google Ads API Overview page" → Upgrade access level → Apply for access.
  assert.equal(
    googleAdsApiPageUrl("123456789012"),
    "https://console.cloud.google.com/google/ads-apis/overview?project=123456789012",
  );
  assert.equal(GOOGLE_OWN_APP_LINKS.adsApiPage, "https://console.cloud.google.com/google/ads-apis/overview");
  assert.ok(!googleAdsApiPageUrl(null).includes("/apis/api/"));
});

test("with an app saved, a lane's APIs come with one link into that app's project", () => {
  // An app made for another Google agent never turned this lane's APIs on, and
  // Google says so only after a sign-in: the card asks first (2026-12-04).
  const clientId = "251058045443-abc123.apps.googleusercontent.com";
  const analytics = googleLaneApis(GOOGLE_ANALYTICS_APIS, clientId);
  assert.deepEqual(analytics?.names, [
    "Google Analytics Admin API",
    "Google Analytics Data API",
    "Google Search Console API",
  ]);
  assert.equal(
    analytics?.enableUrl,
    "https://console.cloud.google.com/flows/enableapi?apiid=analyticsadmin.googleapis.com,analyticsdata.googleapis.com,searchconsole.googleapis.com&project=251058045443",
  );
  const ads = googleLaneApis([GOOGLE_ADS_API], clientId);
  assert.deepEqual(ads?.names, ["Google Ads API"]);
  assert.match(ads?.enableUrl ?? "", /apiid=googleads\.googleapis\.com&project=251058045443$/);
  // No app saved: nothing to ask, the guide's step 2 covers a new one.
  assert.equal(googleLaneApis(GOOGLE_ANALYTICS_APIS, null), null);
  // An id of another shape still gets the link, without a project.
  assert.equal(googleLaneApis([GOOGLE_ADS_API], "odd-id")?.enableUrl, GOOGLE_OWN_APP_LINKS.enableAdsApi);
});

// What a saved Google Cloud project is called on a Google card, in its picker
// and in Keychain (docs/integrations/google-own-app.md, "Names").

const FIRST = "123456789012-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6.apps.googleusercontent.com";
const SAME_PROJECT = "123456789012-z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4.apps.googleusercontent.com";
const OTHER_PROJECT = "987654321098-q7r8s9t0u1v2w3x4y5z6a7b8c9d0e1f2.apps.googleusercontent.com";
const en = (key: string, values?: Record<string, string>) => translate("en", key, values);
/** A project saved with no name answers its client id as the name (`ownGoogleAppRecords`). */
const unnamed = (clientId: string) => ({ clientId, name: clientId });

test("a project is named only when the owner gave it a name", () => {
  assert.equal(googleAppIsNamed({ clientId: FIRST, name: "Acme Workspace" }), true);
  assert.equal(googleAppIsNamed(unnamed(FIRST)), false);
  assert.equal(googleAppIsNamed({ clientId: FIRST, name: "" }), false);
  assert.equal(googleAppIsNamed({ clientId: FIRST, name: "   " }), false);
});

test("a named project is called by its name", () => {
  const app = { clientId: FIRST, name: "Acme Workspace" };
  assert.equal(googleAppLabel(app, [app], en), "Acme Workspace");
  assert.equal(googleAppLabel(app, [app, unnamed(OTHER_PROJECT)], en), "Acme Workspace");
});

test("a project with no name is called by its project number, never by its client id", () => {
  const app = unnamed(FIRST);
  const label = googleAppLabel(app, [app], en);
  assert.equal(label, "Project number 123456789012");
  assert.doesNotMatch(label, /googleusercontent|a1b2c3d4/);
  // One no longer in the saved list (a connection made through a removed project).
  assert.equal(googleAppLabel(app, [], en), "Project number 123456789012");
});

test("the project number is said in the person's language", () => {
  const app = unnamed(FIRST);
  assert.equal(googleAppLabel(app, [app], (key, values) => translate("ja", key, values)), "プロジェクト番号 123456789012");
  assert.equal(googleAppLabel(app, [app], (key, values) => translate("zh-CN", key, values)), "项目编号 123456789012");
});

test("two unnamed clients of one project are told apart by the start of the client's own part", () => {
  const apps = [unnamed(FIRST), unnamed(SAME_PROJECT)];
  assert.equal(googleAppLabel(apps[0]!, apps, en), "Project number 123456789012 · a1b2c3d4…");
  assert.equal(googleAppLabel(apps[1]!, apps, en), "Project number 123456789012 · z9y8x7w6…");
  // Unnamed clients of different projects already read differently.
  const apart = [unnamed(FIRST), unnamed(OTHER_PROJECT)];
  assert.deepEqual(
    apart.map((app) => googleAppLabel(app, apart, en)),
    ["Project number 123456789012", "Project number 987654321098"],
  );
});

test("the same name twice is told apart by the project number, then by the client", () => {
  const twoProjects = [
    { clientId: FIRST, name: "Acme" },
    { clientId: OTHER_PROJECT, name: "Acme" },
  ];
  assert.deepEqual(
    twoProjects.map((app) => googleAppLabel(app, twoProjects, en)),
    ["Acme · 123456789012", "Acme · 987654321098"],
  );
  const oneProject = [
    { clientId: FIRST, name: "Acme" },
    { clientId: SAME_PROJECT, name: "Acme" },
  ];
  assert.deepEqual(
    oneProject.map((app) => googleAppLabel(app, oneProject, en)),
    ["Acme · 123456789012-a1b2c3d4…", "Acme · 123456789012-z9y8x7w6…"],
  );
});

test("every saved project reads differently, whatever the mix, and the whole id is the last resort", () => {
  const apps = [
    { clientId: FIRST, name: "Acme" },
    { clientId: SAME_PROJECT, name: "Acme" },
    { clientId: OTHER_PROJECT, name: "Acme" },
    unnamed("111111111111-aaaaaaaabbbb.apps.googleusercontent.com"),
    unnamed("111111111111-aaaaaaaacccc.apps.googleusercontent.com"),
    { clientId: "222222222222-zzzz.apps.googleusercontent.com", name: "Sales" },
  ];
  const labels = apps.map((app) => googleAppLabel(app, apps, en));
  assert.equal(new Set(labels).size, apps.length, labels.join(" | "));
  assert.equal(labels[2], "Acme · 987654321098");
  assert.equal(labels[5], "Sales");
  // The two unnamed clients share even the short part, so the whole id tells them apart.
  assert.equal(labels[3], "Project number 111111111111 · 111111111111-aaaaaaaabbbb.apps.googleusercontent.com");
});

test("an id of another shape has no project number to show, so the id is its label", () => {
  const app = unnamed("odd-id");
  assert.equal(googleAppLabel(app, [app], en), "odd-id");
});
