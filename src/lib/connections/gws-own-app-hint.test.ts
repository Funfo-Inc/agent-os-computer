import assert from "node:assert/strict";
import { test } from "node:test";

import { GOOGLE_OWN_APP_LINKS, GOOGLE_WORKSPACE_APIS, googleLaneApis } from "./google-own-app";
import { gwsApisForScopeSet, gwsGoogleAppHint } from "./gws-own-app-hint";

// What `/api/runtime/gws/token` tells a Google Workspace agent about the agent
// computer's own Google Cloud project, so it knows whether there is a setup to
// walk the person through (docs/integrations/google-own-app.md).

test("in the Mac app, no project saved means the sign-in needs one first", () => {
  assert.deepEqual(gwsGoogleAppHint({ googleApp: "missing" }, false), { googleApp: "missing" });
});

test("in the cloud, no project saved is a choice: the sign-in goes through our own apps", () => {
  assert.deepEqual(gwsGoogleAppHint({ googleApp: "missing" }, true), { googleApp: "optional" });
});

test("a saved project, or several, reads the same in the cloud and the Mac app", () => {
  const saved = { googleApp: "saved", enableApisUrl: "https://console.cloud.google.com/flows/enableapi?apiid=x" } as const;
  for (const optional of [true, false]) {
    assert.deepEqual(gwsGoogleAppHint(saved, optional), saved);
    assert.deepEqual(gwsGoogleAppHint({ googleApp: "multiple" }, optional), { googleApp: "multiple" });
  }
});

test("Sam and custom agents need all nine Workspace APIs: the guide's own step 2", () => {
  for (const scope of ["workspace", undefined, null, "something-else"]) {
    assert.deepEqual(gwsApisForScopeSet(scope), [...GOOGLE_WORKSPACE_APIS], String(scope));
  }
  const lane = googleLaneApis(gwsApisForScopeSet("workspace"), "123456789012-abc.apps.googleusercontent.com");
  assert.equal(lane?.enableUrl, `${GOOGLE_OWN_APP_LINKS.enableApis}&project=123456789012`);
});

test("a narrower consent names only the APIs it reaches", () => {
  assert.deepEqual(gwsApisForScopeSet("sheets").map((api) => api.service), ["sheets.googleapis.com"]);
  const calendarDocs = gwsApisForScopeSet("calendar-docs").map((api) => api.service);
  assert.ok(calendarDocs.includes("calendar-json.googleapis.com"));
  assert.ok(!calendarDocs.includes("gmail.googleapis.com"), "Gina's consent has no Gmail");
});
