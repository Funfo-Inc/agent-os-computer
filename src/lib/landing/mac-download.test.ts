import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { MAC_INSTALLER_PATH, macDownload } from "@/lib/downloads/mac-release";

import { landingMacDownload } from "./mac-download";

afterEach(() => {
  delete process.env.LANDING_MAC_DOWNLOAD;
});

test("the landing page offers no Mac download until it is switched on", () => {
  delete process.env.LANDING_MAC_DOWNLOAD;
  assert.equal(landingMacDownload(), null);
  for (const value of ["", "off", "1", "true", "yes"]) {
    process.env.LANDING_MAC_DOWNLOAD = value;
    assert.equal(landingMacDownload(), null, `"${value}" must not switch the download on`);
  }
});

test("`on` gives the installer's address", () => {
  for (const value of ["on", "ON", " on "]) {
    process.env.LANDING_MAC_DOWNLOAD = value;
    assert.equal(landingMacDownload(), MAC_INSTALLER_PATH);
  }
});

test("the address the page links to is one the download route hands out", () => {
  const prefix = "/api/downloads/mac/";
  assert.ok(MAC_INSTALLER_PATH.startsWith(prefix));
  const download = macDownload(MAC_INSTALLER_PATH.slice(prefix.length).split("/"));
  assert.deepEqual(download, { key: "mac-downloads/Agent-OS.dmg", saveAs: "Agent-OS.dmg" });
});
