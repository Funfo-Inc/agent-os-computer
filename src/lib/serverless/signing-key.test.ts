import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";

import { requireSigningKey } from "./crypto";

// Every OAuth `state` and the Google Ads change preview are signed with the
// encryption key. They used to fall back to a fixed string when the key was
// unset; that string is in the source, so anyone could have signed a `state`
// naming someone else's agent. Now a missing key fails the request.

const saved = {
  current: process.env.FUNFO_SECRET_ENCRYPTION_KEY,
  legacy: process.env.MASTRA_ENCRYPTION_KEY,
};

function setKeys(current: string | undefined, legacy: string | undefined) {
  if (current === undefined) delete process.env.FUNFO_SECRET_ENCRYPTION_KEY;
  else process.env.FUNFO_SECRET_ENCRYPTION_KEY = current;
  if (legacy === undefined) delete process.env.MASTRA_ENCRYPTION_KEY;
  else process.env.MASTRA_ENCRYPTION_KEY = legacy;
}

afterEach(() => setKeys(saved.current, saved.legacy));

test("signing refuses to run without the key", () => {
  setKeys(undefined, undefined);
  assert.throws(() => requireSigningKey(), /FUNFO_SECRET_ENCRYPTION_KEY is required/);
});

test("signing uses the key itself, so links signed before the change still verify", () => {
  setKeys("current-key", "legacy-key");
  assert.equal(requireSigningKey(), "current-key");
});

test("the legacy name still works where only it is set", () => {
  setKeys(undefined, "legacy-key");
  assert.equal(requireSigningKey(), "legacy-key");
});

test("no module falls back to a fixed string when the key is unset", () => {
  const roots = ["src", path.join("apps", "mastra-runtime", "src")];
  const fallback =
    /(FUNFO_SECRET_ENCRYPTION_KEY|MASTRA_ENCRYPTION_KEY)\s*(\|\||\?\?)\s*(process\.env\.\w+\s*(\|\||\?\?)\s*)?["'`]/;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(full);
      } else if (/\.(ts|tsx|mts)$/.test(entry.name) && !/\.test\.(ts|tsx|mts)$/.test(entry.name)) {
        // Joined so a fallback split over several lines is caught too.
        const source = readFileSync(full, "utf8").replace(/\s+/g, " ");
        if (fallback.test(source)) offenders.push(full);
      }
    }
  };
  for (const root of roots) walk(root);
  assert.deepEqual(offenders, [], "use requireSigningKey() from src/lib/serverless/crypto.ts");
});
