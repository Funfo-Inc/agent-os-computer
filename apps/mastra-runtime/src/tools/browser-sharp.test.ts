import assert from "node:assert/strict";
import { test } from "node:test";

import { browserDensity, LOCAL_BROWSER_PATH, SHARP_BROWSER_PATH, SHARP_BROWSER_SCALE } from "./browser-sharp";

const here = { exists: () => true, setting: undefined };

test("the cloud's browsers draw at double density too, through the same launcher", () => {
  const sharp = { scale: SHARP_BROWSER_SCALE, executablePath: SHARP_BROWSER_PATH };
  assert.deepEqual(browserDensity({ edition: "cloud" }, here), sharp);
  assert.deepEqual(browserDensity({}, here), sharp);
  // And the same off switch.
  assert.deepEqual(browserDensity({ edition: "cloud" }, { exists: () => true, setting: "1" }), {
    scale: 1,
    executablePath: LOCAL_BROWSER_PATH,
  });
});

test("on a person's own computer the browser starts through the double-density launcher", () => {
  assert.deepEqual(browserDensity({ edition: "local" }, here), {
    scale: SHARP_BROWSER_SCALE,
    executablePath: SHARP_BROWSER_PATH,
  });
});

test("an image without the launcher starts the bundled browser, plain", () => {
  const asked: string[] = [];
  const density = browserDensity(
    { edition: "local" },
    {
      exists: (path) => {
        asked.push(path);
        return false;
      },
      setting: undefined,
    },
  );
  assert.deepEqual(density, { scale: 1, executablePath: undefined });
  assert.deepEqual(asked, [SHARP_BROWSER_PATH]);
});

test("AGENT_OS_BROWSER_SCALE=1 turns it off, through the plain launcher", () => {
  // Still a launcher: it is also what sends `localhost` to the Mac (browser-loopback.ts).
  assert.deepEqual(browserDensity({ edition: "local" }, { exists: () => true, setting: " 1 " }), {
    scale: 1,
    executablePath: LOCAL_BROWSER_PATH,
  });
  assert.deepEqual(browserDensity({ edition: "local" }, { exists: () => false, setting: "1" }), {
    scale: 1,
    executablePath: undefined,
  });
  // Anything else leaves it on: this is an off switch, not a dial.
  assert.equal(browserDensity({ edition: "local" }, { exists: () => true, setting: "3" }).scale, SHARP_BROWSER_SCALE);
});
