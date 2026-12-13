import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MF_EXPENSE_SCOPES,
  mfExpenseAuthorizeError,
  mfExpenseClientHint,
  mfExpenseClientProblem,
  mfExpenseConnectionView,
  mfExpenseIdentity,
  mfExpenseMissingScopes,
} from "./mf-expense-token";

const ID = "aB3dEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
const SECRET = "zY9xWvUtSrQpOnMlKjIhGfEdCbA9876543210_-zyxwv";

test("pasted keys: both needed, one token each, never the same twice", () => {
  assert.equal(mfExpenseClientProblem(ID, SECRET), null);
  assert.match(mfExpenseClientProblem("", SECRET) ?? "", /both/);
  assert.match(mfExpenseClientProblem("has space inside", SECRET) ?? "", /Client ID/);
  assert.match(mfExpenseClientProblem(ID, "short") ?? "", /Client Secret/);
  assert.match(mfExpenseClientProblem(ID, ID) ?? "", /same/);
});

test("the saved app shows as a hint, never the whole id", () => {
  assert.equal(mfExpenseClientHint(ID), "aB3d…bcde");
  assert.equal(mfExpenseClientHint("abcdefgh"), "ab…");
  assert.equal(mfExpenseClientHint(null), null);
});

test("a grant missing a permission names it; an unreported scope is what was asked", () => {
  assert.deepEqual(mfExpenseMissingScopes(MF_EXPENSE_SCOPES.join(" ")), []);
  assert.deepEqual(mfExpenseMissingScopes("user_setting:write transaction:write report:write"), ["office_setting:write"]);
  assert.deepEqual(mfExpenseMissingScopes(""), []);
  assert.deepEqual(mfExpenseMissingScopes(undefined), []);
});

test("identity line: name and office, with the count of other offices", () => {
  assert.equal(mfExpenseIdentity({ member_name: "田中 芽衣", office_name: "株式会社サンプル", office_count: 1 }), "田中 芽衣 · 株式会社サンプル");
  assert.equal(mfExpenseIdentity({ member_name: "田中 芽衣", office_name: "本社", office_count: 3 }), "田中 芽衣 · 本社 (+2)");
  assert.equal(mfExpenseIdentity({}), null);
});

test("status: keys alone are pending, a finished sign-in is active", () => {
  assert.deepEqual(mfExpenseConnectionView(null), {
    status: "disconnected",
    accountEmail: null,
    error: null,
    hasClient: false,
    clientIdHint: null,
  });
  const keysOnly = mfExpenseConnectionView({
    status: "active",
    error: null,
    stored: { client_id: ID, client_secret: SECRET },
  });
  assert.equal(keysOnly.status, "pending", "a stale active row without tokens isn't connected");
  assert.equal(keysOnly.hasClient, true);
  assert.equal(keysOnly.accountEmail, null);
  const signedIn = mfExpenseConnectionView({
    status: "active",
    error: null,
    stored: { client_id: ID, client_secret: SECRET, refresh_token: "r", member_name: "田中", office_name: "本社" },
  });
  assert.equal(signedIn.status, "active");
  assert.equal(signedIn.accountEmail, "田中 · 本社");
  const broken = mfExpenseConnectionView({
    status: "error",
    error: "revoked",
    stored: { client_id: ID, client_secret: SECRET, refresh_token: "r" },
  });
  assert.equal(broken.status, "error");
  assert.equal(broken.error, "revoked");
});

test("callback errors tell the person what to fix in Cloud Expense", () => {
  const scope = mfExpenseAuthorizeError("invalid_scope");
  for (const name of MF_EXPENSE_SCOPES) assert.ok(scope.includes(name), `names ${name}`);
  assert.match(mfExpenseAuthorizeError("access_denied"), /cancelled/);
  assert.match(mfExpenseAuthorizeError("invalid_request", "redirect_uri mismatch"), /Redirect URI/);
  assert.equal(mfExpenseAuthorizeError("server_error", "oops"), "server_error: oops");
});
