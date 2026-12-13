import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

// A cloud provider that does everything and the local edition's, which only
// runs commands: fakes, so the test runs in a build without the cloud folder.
const noop = async () => {
  throw new Error("not called");
};
stub("server-only", {});
stub("./installed-drivers", {
  DEFAULT_RUNTIME_PROVIDER: "cloud",
  INSTALLED_RUNTIME_DRIVERS: [
    {
      provider: "cloud",
      canSleep: true,
      idleMinutes: () => 30,
      exec: noop,
      restart: noop,
      redeployToImage: noop,
      size: {
        get: noop,
        setPlan: noop,
        setVolume: noop,
        defaults: () => ({ plan: "small", browserPlan: "large", volumeGb: 10 }),
      },
    },
    { provider: "local", canSleep: false, exec: noop },
  ],
});

const registry = require("./driver-registry") as typeof import("./driver-registry");

test("a provider can do what its driver has", () => {
  for (const ability of ["sleep", "update", "restart", "resize", "exec"] as const) {
    assert.equal(registry.runtimeProviderCan("cloud", ability), true, ability);
  }
  assert.equal(registry.runtimeProviderCan("local", "exec"), true);
  for (const ability of ["sleep", "update", "restart", "resize"] as const) {
    assert.equal(registry.runtimeProviderCan("local", ability), false, ability);
  }
});

test("a retired or unknown provider can do nothing", () => {
  for (const provider of ["retired", "", null, undefined]) {
    assert.equal(registry.runtimeProviderCan(provider, "exec"), false, String(provider));
    assert.equal(registry.runtimeProviderCan(provider, "sleep"), false, String(provider));
  }
});

test("queries pick the providers that can", () => {
  assert.deepEqual(registry.runtimeProvidersThatCan("sleep"), ["cloud"]);
  assert.deepEqual(registry.runtimeProvidersThatCan("update"), ["cloud"]);
  assert.deepEqual(registry.runtimeProvidersThatCan("exec"), ["cloud", "local"]);
});

test("the idle setting and new sizes come from the drivers", () => {
  assert.equal(registry.runtimeIdleMinutesSetting(), 30);
  assert.deepEqual(registry.runtimeSizeDefaults(), { plan: "small", browserPlan: "large", volumeGb: 10 });
});

// The tool installer kept its own list of providers once, without `local`, and
// every specialist that installs a tool failed in the Mac app.
test("the tool installer asks the driver, and its refusal names no provider", () => {
  const source = readFileSync(new URL("../api/runtime-tools.ts", import.meta.url), "utf8");
  const gate = source.slice(source.indexOf("async function requireExecCapableRuntime"));
  const body = gate.slice(0, gate.indexOf("\n}\n"));
  assert.match(body, /runtimeProviderCan\(provider, "exec"\)/);
  const message = body.slice(body.indexOf("throw new Error(", body.indexOf("runtimeProviderCan")));
  assert.doesNotMatch(message, /mastra|runtime|local/i);
});
