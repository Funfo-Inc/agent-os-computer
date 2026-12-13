import assert from "node:assert/strict";
import { test } from "node:test";

import { readExpectedVersion, specialistVersionSkewResponse } from "./version-skew";
import type { SpecialistTemplate } from "./types";

const template = { slug: "screenshot-librarian", version: "1.3.0" } as SpecialistTemplate;

test("readExpectedVersion accepts a version and rejects everything else", () => {
  assert.equal(readExpectedVersion({ expectedVersion: "1.3.0" }), "1.3.0");
  assert.equal(readExpectedVersion({ expectedVersion: "  1.3.0  " }), "1.3.0");
  assert.equal(readExpectedVersion({ expectedVersion: "" }), null);
  assert.equal(readExpectedVersion({ expectedVersion: 130 }), null);
  assert.equal(readExpectedVersion({}), null);
  assert.equal(readExpectedVersion(null), null);
  assert.equal(readExpectedVersion("1.3.0"), null);
});

test("a matching version is allowed through", () => {
  assert.equal(specialistVersionSkewResponse(template, "1.3.0"), null);
});

test("no expected version skips the check, so older clients still work", () => {
  assert.equal(specialistVersionSkewResponse(template, null), null);
});

test("a client offering a version this server does not ship is refused with 409", async () => {
  // The real failure: a tab loaded before the release POSTs an apply for 1.3.0
  // to a lambda still on 1.2.0. Without this the write lands at 1.2.0 and
  // reports success.
  const res = specialistVersionSkewResponse(
    { slug: "screenshot-librarian", version: "1.2.0" } as SpecialistTemplate,
    "1.3.0",
  );
  assert.ok(res, "expected a refusal");
  assert.equal(res.status, 409);
  const body = (await res.json()) as {
    code: string;
    expectedVersion: string;
    serverVersion: string;
    error: string;
  };
  assert.equal(body.code, "version-skew");
  assert.equal(body.expectedVersion, "1.3.0");
  assert.equal(body.serverVersion, "1.2.0");
  // The message has to tell the user what to DO — a bare mismatch reads as a bug.
  assert.match(body.error, /Reload the page/);
});

test("skew is refused in the other direction too — a stale client on a new server", () => {
  const res = specialistVersionSkewResponse(template, "1.2.0");
  assert.ok(res);
  assert.equal(res.status, 409);
});
