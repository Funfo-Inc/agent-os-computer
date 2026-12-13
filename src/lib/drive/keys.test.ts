import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// `keys` is a server-only module; stub the guard the way the other
// server-module tests here do, so it is importable under `node --test`.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

const TENANT = "11111111-1111-4111-8111-111111111111";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("newDriveObjectLocation", () => {
  it("gives the row its id and the key built from that id", async () => {
    const { newDriveObjectLocation, tenantDriveKey } = await import("./keys");
    const location = newDriveObjectLocation(TENANT);
    assert.match(location.id, UUID_RE);
    assert.equal(location.key, tenantDriveKey(TENANT, location.id));
    assert.equal(location.key, `tenants/${TENANT}/drive/${location.id}`);
  });

  it("never gives two uploads the same key, which is what let them collide", async () => {
    const { newDriveObjectLocation } = await import("./keys");
    const keys = new Set(Array.from({ length: 200 }, () => newDriveObjectLocation(TENANT).key));
    assert.equal(keys.size, 200);
  });
});

describe("Drive file rows", () => {
  // `drive_objects` is unique on (r2_bucket, r2_key) and every tenant shares
  // the bucket. A row inserted with a fixed placeholder key makes every upload
  // in the product wait on every other, and a row stranded on the placeholder
  // blocks them all (keys.ts). This fails when a new insert brings one back.
  it("are never inserted with a placeholder key", () => {
    const srcRoot = fileURLToPath(new URL("../../", import.meta.url));
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) continue;
        if (/r2_key:\s*["'`](pending|placeholder|tbd)["'`]/i.test(readFileSync(full, "utf8"))) {
          offenders.push(relative(srcRoot, full));
        }
      }
    };
    walk(srcRoot);
    assert.deepEqual(offenders, []);
  });
});
