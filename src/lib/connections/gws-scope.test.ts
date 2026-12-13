import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";

import {
  GWS_SCOPE_SETS,
  gwsOauthAppForScope,
  gwsOauthClientFromEnv,
  isGwsScopeSet,
  storedGwsOauthApp,
} from "./gws-scope";
import {
  connectionLaneById,
  isOauthPopupLane,
  oauthCardCopyForScope,
  resolveTemplateLaneScope,
} from "./lanes";

const SCOPE = "https://www.googleapis.com/auth/";

// Google's restricted scopes in the families this lane touches. Any of them
// in the `calendar-docs` preset puts Gina's consent back behind the yearly
// security assessment, and the verified app would show the warning again.
const RESTRICTED = [
  "https://mail.google.com/",
  `${SCOPE}gmail.modify`,
  `${SCOPE}gmail.readonly`,
  `${SCOPE}gmail.compose`,
  `${SCOPE}gmail.insert`,
  `${SCOPE}gmail.metadata`,
  `${SCOPE}drive`,
  `${SCOPE}drive.readonly`,
  `${SCOPE}drive.metadata`,
  `${SCOPE}drive.metadata.readonly`,
  `${SCOPE}drive.scripts`,
];

test("Gina's calendar-docs consent asks for no restricted scope", () => {
  const scopes = GWS_SCOPE_SETS["calendar-docs"];
  for (const scope of RESTRICTED) {
    assert.ok(!scopes.includes(scope), `${scope} is restricted`);
  }
  assert.ok(!scopes.some((scope) => scope.includes("/gmail.")), "no Gmail scope at all");
});

test("the calendar-docs scopes are exactly the list submitted for verification", () => {
  // docs/plans/app-verification.md, step 3. A scope added after verification
  // passes means another review, so a change here must be deliberate.
  assert.deepEqual(
    [...GWS_SCOPE_SETS["calendar-docs"]].sort(),
    [
      "email",
      "openid",
      `${SCOPE}calendar`,
      `${SCOPE}contacts`,
      `${SCOPE}documents`,
      `${SCOPE}drive.file`,
      `${SCOPE}forms.body`,
      `${SCOPE}forms.responses.readonly`,
      `${SCOPE}presentations`,
      `${SCOPE}spreadsheets`,
      `${SCOPE}tasks`,
    ].sort(),
  );
});

test("Sam's full workspace consent is unchanged", () => {
  assert.deepEqual(GWS_SCOPE_SETS.workspace, [
    "openid",
    "email",
    `${SCOPE}gmail.modify`,
    `${SCOPE}calendar`,
    `${SCOPE}drive`,
    `${SCOPE}documents`,
    `${SCOPE}spreadsheets`,
    `${SCOPE}presentations`,
    `${SCOPE}tasks`,
    `${SCOPE}contacts`,
    `${SCOPE}forms.body`,
  ]);
});

test("every preset names the signed-in account", () => {
  for (const scopes of Object.values(GWS_SCOPE_SETS)) {
    assert.ok(scopes.includes("openid") && scopes.includes("email"));
  }
});

test("Gina's template declares the calendar-docs preset; Sam declares none", () => {
  const gina = resolveTemplateLaneScope("google-calendar-docs-1a2b3c4d", "google-calendar-docs", "gws");
  assert.equal(gina, "calendar-docs");
  assert.ok(isGwsScopeSet(gina));
  // Slug inference alone (an unstamped row) resolves the same template.
  assert.equal(resolveTemplateLaneScope("google-calendar-docs-1a2b3c4d", null, "gws"), "calendar-docs");
  assert.equal(resolveTemplateLaneScope("gws-1a2b3c4d", "gws", "gws"), undefined);
  assert.ok(!isGwsScopeSet("everything"));
  assert.ok(!isGwsScopeSet(["calendar-docs"]));
});

test("Gina's connect card describes her consent, not Gmail and Drive", () => {
  const lane = connectionLaneById("gws");
  assert.ok(lane && isOauthPopupLane(lane));
  const base = lane.oauthCard;
  const gina = oauthCardCopyForScope(base, "calendar-docs", false);
  assert.notEqual(gina.description, base.description);
  assert.notEqual(gina.connectedDescription, base.connectedDescription);
  assert.match(gina.description, /can't read your Gmail/);
  // The rest of the card (labels, popup contract) stays the lane's.
  assert.equal(gina.connectLabel, base.connectLabel);
  assert.equal(gina.popupMessageType, base.popupMessageType);
  // No template preset, an unknown one, or a chooser on screen: the lane's copy.
  assert.equal(oauthCardCopyForScope(base, null, false), base);
  assert.equal(oauthCardCopyForScope(base, "workspace", false), base);
  assert.equal(oauthCardCopyForScope(base, "calendar-docs", true), base);
  for (const key of [gina.description, gina.reconnectDescription, gina.connectedDescription]) {
    assert.ok(key.includes("Google"), key);
    assert.ok(dictionaries.ja[key], `no ja for "${key}"`);
    assert.ok(dictionaries["zh-CN"][key], `no zh-CN for "${key}"`);
  }
  assert.ok(gina.reconnectDescription.includes(lane.brand), "reconnect copy names the lane's brand");
});

test("Gina signs in through her own Google app; everything else through Sam's", () => {
  assert.equal(gwsOauthAppForScope("calendar-docs"), "calendar-docs");
  assert.equal(gwsOauthAppForScope("workspace"), "workspace");
  assert.equal(gwsOauthAppForScope("sheets"), "workspace");
});

test("a stored connection refreshes through the app that issued it", () => {
  assert.equal(storedGwsOauthApp("calendar-docs"), "calendar-docs");
  assert.equal(storedGwsOauthApp("workspace"), "workspace");
  // Rows from before there were two apps carry no marker: all came from Sam's.
  assert.equal(storedGwsOauthApp(undefined), "workspace");
  assert.equal(storedGwsOauthApp("something-else"), "workspace");
});

test("each app uses only its own client: no fallback to the other, or to Business Profile's", () => {
  const none = {
    googleWorkspaceOauthClientId: null,
    googleWorkspaceOauthClientSecret: null,
    googleCalendarDocsOauthClientId: null,
    googleCalendarDocsOauthClientSecret: null,
  };
  assert.equal(gwsOauthClientFromEnv("workspace", none), null);
  assert.equal(gwsOauthClientFromEnv("calendar-docs", none), null);
  // The Business Profile client lives in the verified project now: a
  // deployment with only that one set must not hand it to Sam (or Gina).
  const gbpOnly = { ...none, googleBusinessOauthClientId: "gbp", googleBusinessOauthClientSecret: "b" };
  assert.equal(gwsOauthClientFromEnv("workspace", gbpOnly), null);
  assert.equal(gwsOauthClientFromEnv("calendar-docs", gbpOnly), null);

  const samOnly = { ...none, googleWorkspaceOauthClientId: "sam", googleWorkspaceOauthClientSecret: "s" };
  assert.deepEqual(gwsOauthClientFromEnv("workspace", samOnly), { id: "sam", secret: "s" });
  assert.equal(gwsOauthClientFromEnv("calendar-docs", samOnly), null, "Gina never borrows Sam's app");

  const ginaOnly = { ...none, googleCalendarDocsOauthClientId: "gina", googleCalendarDocsOauthClientSecret: "g" };
  assert.deepEqual(gwsOauthClientFromEnv("calendar-docs", ginaOnly), { id: "gina", secret: "g" });
  assert.equal(gwsOauthClientFromEnv("workspace", ginaOnly), null, "Sam never borrows Gina's app");

  // Half a pair is no client.
  assert.equal(gwsOauthClientFromEnv("workspace", { ...none, googleWorkspaceOauthClientId: "sam" }), null);
});
