import assert from "node:assert/strict";
import { test } from "node:test";

import { NextResponse } from "next/server";

import {
  PUBLIC_PAGE_NO_CACHE,
  PUBLIC_PAGE_SHARED_CACHE,
  publicPageCacheControl,
  responseCarriesCookie,
} from "./public-page-cache";

test("a published page without a cookie may be held by a shared cache", () => {
  const response = NextResponse.next();
  assert.equal(responseCarriesCookie(response), false);
  assert.equal(publicPageCacheControl(responseCarriesCookie(response)), PUBLIC_PAGE_SHARED_CACHE);
  assert.match(PUBLIC_PAGE_SHARED_CACHE, /s-maxage=60/);
});

test("a published page that renews a session is never stored", () => {
  const response = NextResponse.next();
  response.cookies.set("sb-project-auth-token", "renewed", { httpOnly: true });
  assert.equal(responseCarriesCookie(response), true);
  const header = publicPageCacheControl(responseCarriesCookie(response));
  assert.equal(header, PUBLIC_PAGE_NO_CACHE);
  assert.doesNotMatch(header, /public|s-maxage/);
});

test("a cookie set as a plain header counts too", () => {
  const headers = new Headers({ "set-cookie": "a=b" });
  assert.equal(responseCarriesCookie({ headers }), true);
});
