import assert from "node:assert/strict";
import { test } from "node:test";

import { accountShareUrl, parseOrigin, servesPublicFileKind, SHARE_HOST_PATHS } from "./share-origin";

const SHARE = "https://files.agent-os.link";

test("a share domain is an https origin and nothing more", () => {
  assert.equal(parseOrigin("https://files.agent-os.link"), SHARE);
  assert.equal(parseOrigin(" https://files.agent-os.link/ "), SHARE);
  assert.equal(parseOrigin("http://localhost:3001"), "http://localhost:3001");
  for (const bad of ["", "   ", "files.agent-os.link", "http://files.agent-os.link", "https://files.agent-os.link/p",
    "https://files.agent-os.link/?x=1", "https://user:pw@files.agent-os.link", "javascript:alert(1)", undefined, null]) {
    assert.equal(parseOrigin(bad), null, String(bad));
  }
});

test("with a share domain, free shares are served only there and members' only elsewhere", () => {
  assert.equal(servesPublicFileKind("account", "files.agent-os.link", SHARE), true);
  assert.equal(servesPublicFileKind("account", "FILES.agent-os.link", SHARE), true);
  assert.equal(servesPublicFileKind("account", "www.agent-os.sh", SHARE), false);
  assert.equal(servesPublicFileKind("account", null, SHARE), false);
  assert.equal(servesPublicFileKind("member", "www.agent-os.sh", SHARE), true);
  assert.equal(servesPublicFileKind("member", "files.agent-os.link", SHARE), false);
});

test("without a share domain, one address serves both", () => {
  for (const host of ["www.agent-os.sh", "localhost:3000", null]) {
    assert.equal(servesPublicFileKind("account", host, null), true);
    assert.equal(servesPublicFileKind("member", host, null), true);
  }
});

test("a free share's link is on the share domain, when there is one", () => {
  assert.equal(accountShareUrl("a".repeat(32), SHARE), `${SHARE}/p/files/${"a".repeat(32)}`);
  assert.equal(accountShareUrl("a".repeat(32), null), null);
});

test("the share domain answers only the share page and what it loads", () => {
  // next.config.ts redirects `/:path((?!SHARE_HOST_PATHS).*)` on the share host.
  const elsewhere = new RegExp(`^/(?:(?!${SHARE_HOST_PATHS}).*)$`);
  for (const path of ["/p/files/abc", "/api/public/files/abc", "/api/public/files/abc/report", "/_next/static/chunks/x.js",
    "/images/agent-os-mark.svg", "/favicon.ico", "/icon.svg", "/robots.txt"]) {
    assert.equal(elsewhere.test(path), false, path);
  }
  for (const path of ["/", "/login", "/auth/mac", "/app", "/api/mac/link/start", "/api/w/acme/agents", "/p/abc", "/p/file-link-preview"]) {
    assert.equal(elsewhere.test(path), true, path);
  }
});
