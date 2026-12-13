import assert from "node:assert/strict";
import { test } from "node:test";

import { gtmBootstrapScript, LANDING_GTM_CONTAINER_ID, landingGtmContainerId } from "./google-tag-manager";

const CONTAINER = "GTM-TEST1234";

test("only the production deployment loads the container", () => {
  assert.equal(landingGtmContainerId({ VERCEL_ENV: "production" }, CONTAINER), CONTAINER);
  for (const VERCEL_ENV of [undefined, "", "preview", "development", "Production"]) {
    assert.equal(landingGtmContainerId({ VERCEL_ENV }, CONTAINER), null, `VERCEL_ENV=${VERCEL_ENV}`);
  }
});

test("an empty container id loads nothing, even in production", () => {
  assert.equal(landingGtmContainerId({ VERCEL_ENV: "production" }, ""), null);
  // The built-in id, or nothing when a copy of this code has emptied it.
  assert.equal(landingGtmContainerId({ VERCEL_ENV: "production" }), LANDING_GTM_CONTAINER_ID || null);
});

test("the snippet starts the page-view clock and loads this container", () => {
  const dataLayer: unknown[] = [];
  const inserted: { async?: boolean; src?: string }[] = [];
  const document = {
    getElementsByTagName: () => [{ parentNode: { insertBefore: (node: { async?: boolean; src?: string }) => inserted.push(node) } }],
    createElement: () => ({}),
  };
  new Function("window", "document", gtmBootstrapScript(CONTAINER))({ dataLayer }, document);

  assert.equal(dataLayer.length, 1);
  assert.deepEqual(Object.keys(dataLayer[0] as object).sort(), ["event", "gtm.start"]);
  assert.equal((dataLayer[0] as { event: string }).event, "gtm.js");
  assert.deepEqual(inserted, [{ async: true, src: `https://www.googletagmanager.com/gtm.js?id=${CONTAINER}` }]);
});
