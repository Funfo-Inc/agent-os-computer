import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { SITE_URL } from "@/lib/branding";

import { MAC_DOWNLOAD_PREFIX, MAC_INSTALLER_PATH, macDownload } from "./mac-release";

const HASH = "a".repeat(64);

describe("which stored file a Mac download request names", () => {
  it("names the list, a file by its hash, and the installer", () => {
    assert.deepEqual(macDownload(["release.json"]), { key: `${MAC_DOWNLOAD_PREFIX}release.json` });
    assert.deepEqual(macDownload(["release.json.sig"]), { key: `${MAC_DOWNLOAD_PREFIX}release.json.sig` });
    assert.deepEqual(macDownload(["NOTICES.txt"]), { key: `${MAC_DOWNLOAD_PREFIX}NOTICES.txt` });
    assert.deepEqual(macDownload(["appcast.xml"]), { key: `${MAC_DOWNLOAD_PREFIX}appcast.xml` });
    assert.deepEqual(macDownload(["blobs", "sha256", HASH]), {
      key: `${MAC_DOWNLOAD_PREFIX}blobs/sha256/${HASH}`,
    });
    assert.deepEqual(macDownload(["Agent-OS.dmg"]), {
      key: `${MAC_DOWNLOAD_PREFIX}Agent-OS.dmg`,
      saveAs: "Agent-OS.dmg",
    });
    assert.deepEqual(macDownload(["Agent-OS-0.328.0.dmg"]), {
      key: `${MAC_DOWNLOAD_PREFIX}Agent-OS-0.328.0.dmg`,
      saveAs: "Agent-OS-0.328.0.dmg",
    });
  });

  it("names nothing else: no other file, no way out of the folder", () => {
    for (const path of [
      undefined,
      [],
      ["release.json", "x"],
      ["release.json.sig.bak"],
      ["release.sig"],
      ["notices.txt"],
      ["notices.json"],
      ["appcast.xml.bak"],
      ["Appcast.xml"],
      ["appcast", "xml"],
      ["Release.json"],
      ["blobs", "sha256", "A".repeat(64)],
      ["blobs", "sha256", "a".repeat(63)],
      ["blobs", "sha256", `${HASH}.part`],
      ["blobs", "md5", HASH],
      ["..", "release.json"],
      ["blobs", "sha256", "..", "..", "..", "secrets"],
      ["%2e%2e", "release.json"],
      ["Agent-OS.dmg", ".."],
      ["Agent-OS-latest.dmg"],
      ["agent-os.dmg"],
      ["Agent-OS.zip"],
      ["users", "someone", "file.pdf"],
    ]) {
      assert.equal(macDownload(path), null, JSON.stringify(path));
    }
  });

  it("keeps every answer under the download folder", () => {
    for (const path of [["release.json"], ["blobs", "sha256", HASH], ["Agent-OS.dmg"]]) {
      const found = macDownload(path);
      assert.ok(found?.key.startsWith(MAC_DOWNLOAD_PREFIX));
      assert.ok(!found?.key.includes(".."));
    }
  });
});

describe("where the open-source README sends people for the Mac app", () => {
  // The public README is oss/public/README.md here, and the export puts it at
  // the root of the open-source tree, where this test runs too.
  const readme = readFileSync(existsSync("oss/public/README.md") ? "oss/public/README.md" : "README.md", "utf8");
  const download = readme.indexOf(`](${SITE_URL}${MAC_INSTALLER_PATH})`);

  it("links the installer's address on the site, so the link moves with the route", () => {
    assert.ok(download > 0, `the README has no link to ${SITE_URL}${MAC_INSTALLER_PATH}`);
  });

  it("offers the download before any other way to run Agent OS", () => {
    const others = ["## Other ways to run it", "## Run it with Docker", "## Build the Mac app yourself"];
    for (const heading of others) {
      const at = readme.indexOf(heading);
      assert.ok(at > 0, `the README has no "${heading}"`);
      assert.ok(download < at, `"${heading}" comes before the download`);
    }
  });
});
