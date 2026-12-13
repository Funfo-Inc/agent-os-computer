import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveOAuthCallbackUrl } from "./callback-url";

const PATH = "/api/gws/oauth/callback";

test("a configured callback origin wins over the request origin and APP_URL", () => {
  // An agent computer created before the domain move calls in through the old alias.
  assert.equal(
    resolveOAuthCallbackUrl(PATH, {
      configured: "https://www.agent-os.sh/",
      fallback: "https://old-alias.example.com",
      appUrl: "https://www.agent-os.sh",
    }),
    "https://www.agent-os.sh/api/gws/oauth/callback",
  );
});

test("unset, callbacks keep today's behavior: the caller's origin, else APP_URL", () => {
  assert.equal(
    resolveOAuthCallbackUrl(PATH, { configured: null, fallback: "http://localhost:3000", appUrl: "https://www.agent-os.sh" }),
    "http://localhost:3000/api/gws/oauth/callback",
  );
  assert.equal(
    resolveOAuthCallbackUrl(PATH, { configured: undefined, appUrl: "https://www.agent-os.sh//" }),
    "https://www.agent-os.sh/api/gws/oauth/callback",
  );
  assert.equal(resolveOAuthCallbackUrl(PATH, { configured: "", appUrl: null }), PATH);
});

test("the address a server listens on is never where a sign-in comes back to", () => {
  // The Mac app's web server reads its own requests as 0.0.0.0.
  assert.equal(
    resolveOAuthCallbackUrl(PATH, {
      configured: null,
      fallback: "http://0.0.0.0:3110",
      appUrl: "http://127.0.0.1:3110",
    }),
    `http://127.0.0.1:3110${PATH}`,
  );
  assert.equal(
    resolveOAuthCallbackUrl(PATH, { configured: null, fallback: "http://[::]:3110", appUrl: "http://127.0.0.1:3110/" }),
    `http://127.0.0.1:3110${PATH}`,
  );
  // A real address still wins over APP_URL, as before.
  assert.equal(
    resolveOAuthCallbackUrl(PATH, { configured: null, fallback: "http://127.0.0.1:3110", appUrl: "https://www.agent-os.sh" }),
    `http://127.0.0.1:3110${PATH}`,
  );
  // With nothing better, the listen address is still better than no host at all.
  assert.equal(
    resolveOAuthCallbackUrl(PATH, { configured: null, fallback: "http://0.0.0.0:3110", appUrl: null }),
    `http://0.0.0.0:3110${PATH}`,
  );
});
