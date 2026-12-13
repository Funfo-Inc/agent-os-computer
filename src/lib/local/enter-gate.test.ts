import assert from "node:assert/strict";
import { test } from "node:test";

import { LOCAL_ENTER_HEADER, localEnterAllowed } from "./enter-gate";

const SECRET = "a".repeat(64);

test("with the secret set, only a request carrying it is signed in", () => {
  assert.equal(localEnterAllowed(new Headers({ [LOCAL_ENTER_HEADER]: SECRET }), SECRET), true);
  // A request from inside the VM reaches the web app with no header, or one it made up.
  assert.equal(localEnterAllowed(new Headers(), SECRET), false);
  assert.equal(localEnterAllowed(new Headers({ [LOCAL_ENTER_HEADER]: "" }), SECRET), false);
  assert.equal(localEnterAllowed(new Headers({ [LOCAL_ENTER_HEADER]: "b".repeat(64) }), SECRET), false);
  assert.equal(localEnterAllowed(new Headers({ [LOCAL_ENTER_HEADER]: SECRET.slice(1) }), SECRET), false);
  assert.equal(localEnterAllowed(new Headers({ [LOCAL_ENTER_HEADER]: `${SECRET}a` }), SECRET), false);
});

test("the header name is the one the front door sends", () => {
  assert.equal(localEnterAllowed(new Headers({ "X-Agent-OS-Enter": SECRET }), SECRET), true);
});

test("with no secret set (the Docker edition, an older Mac app), it signs in as before", () => {
  assert.equal(localEnterAllowed(new Headers(), undefined), true);
  assert.equal(localEnterAllowed(new Headers(), ""), true);
  assert.equal(localEnterAllowed(new Headers(), "   "), true);
});

test("it reads LOCAL_ENTER_SECRET by default", () => {
  const before = process.env.LOCAL_ENTER_SECRET;
  try {
    process.env.LOCAL_ENTER_SECRET = SECRET;
    assert.equal(localEnterAllowed(new Headers()), false);
    assert.equal(localEnterAllowed(new Headers({ [LOCAL_ENTER_HEADER]: SECRET })), true);
  } finally {
    if (before === undefined) delete process.env.LOCAL_ENTER_SECRET;
    else process.env.LOCAL_ENTER_SECRET = before;
  }
});
