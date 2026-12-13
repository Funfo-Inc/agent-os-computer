import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Value = ReturnType<typeof import("./runtime-sleep-context").useRuntimeSleeping>;
type Status = { sleeping: boolean; status: string; scaleToZeroEnabled: boolean };
const source = ts.transpileModule(
  readFileSync(new URL("./runtime-sleep-context.tsx", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
).outputText;

// Exercise the actual provider, including its effect cleanup and expiry timer.
function mount(t: TestContext, initial: Status) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1_000_000 });
  const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let cursor = 0;
  let dirty = true;
  let effects: (() => void)[] = [];
  let status = initial;
  let calls = 0;
  let value: Value;
  function memo(factory: () => unknown, deps: readonly unknown[]) {
    const slot = slots[cursor++] ??= {};
    if (!slot.deps || deps.some((item, i) => !Object.is(item, slot.deps![i]))) {
      slot.value = factory(); slot.deps = deps;
    }
    return slot.value;
  }
  const react = {
    createContext: () => ({ Provider: "provider" }),
    useState(initialValue: unknown) {
      const slot = slots[cursor++] ??= { value: initialValue };
      return [slot.value, (next: unknown) => {
        if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; }
      }];
    },
    useRef(initialValue: unknown) { return memo(() => ({ current: initialValue }), []); },
    useMemo: memo,
    useCallback(fn: unknown, deps: readonly unknown[]) { return memo(() => fn, deps); },
    useEffect(effect: () => (() => void) | void, deps: readonly unknown[]) {
      const slot = slots[cursor++] ??= {};
      if (!slot.deps || deps.some((item, i) => !Object.is(item, slot.deps![i]))) {
        slot.deps = deps;
        effects.push(() => { slot.cleanup?.(); slot.cleanup = effect() || undefined; });
      }
    },
  };
  let apiFetch = async () => { calls++; return Response.json(status); };
  const modules: Record<string, unknown> = {
    react,
    "react/jsx-runtime": { jsx: (_type: unknown, props: { value: Value }) => props.value },
    "@/lib/api/workspace-fetch": { useWorkspaceApi: () => apiFetch },
    "@/components/settings/mastra-runtime-card": { isTransitionalRuntimeStatus: (s: string) => s === "starting" },
  };
  const exports = {} as { RuntimeSleepProvider: (props: { children: null }) => Value };
  runInNewContext(source, {
    exports, Date, Event, setTimeout, clearTimeout, setInterval, clearInterval,
    document, window: new EventTarget(),
    require(id: string) { assert.ok(id in modules, id); return modules[id]; },
  });
  async function flush() {
    for (let pass = 0; pass < 20; pass++) {
      if (dirty) {
        dirty = false; cursor = 0; effects = [];
        value = exports.RuntimeSleepProvider({ children: null });
        effects.forEach((effect) => effect());
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (!dirty) return;
    }
    assert.fail("Provider did not settle");
  }
  t.after(() => { slots.forEach((slot) => slot.cleanup?.()); t.mock.timers.reset(); });
  return {
    flush,
    get calls() { return calls; },
    get value() { return value; },
    setStatus(next: Status) { status = next; },
    switchComputer(next: Status) {
      status = next;
      apiFetch = async () => { calls++; return Response.json(status); };
      dirty = true;
    },
    visible(visible: boolean) { document.visibilityState = visible ? "visible" : "hidden"; document.dispatchEvent(new Event("visibilitychange")); },
    async advance(ms: number) {
      while (ms > 0) { const step = Math.min(ms, 15_000); t.mock.timers.tick(step); await flush(); ms -= step; }
    },
  };
}
const asleep = { sleeping: true, status: "completed", scaleToZeroEnabled: true };
const awake = { ...asleep, sleeping: false };

test("a steadily sleeping tab makes 60 reads per hour after its initial read", async (t) => {
  const view = mount(t, asleep);
  await view.flush();
  assert.equal(view.value.sleeping, true);
  assert.equal(view.calls, 1);
  await view.advance(3_600_000);
  assert.equal(view.calls, 61);
});

test("a wake attempt polls quickly for two minutes then returns to minute polling", async (t) => {
  const view = mount(t, asleep);
  await view.flush();
  view.value.watchWake(); await view.flush();
  await view.advance(120_000);
  assert.equal(view.calls, 9);
  await view.advance(45_000);
  assert.equal(view.calls, 9);
  await view.advance(15_000);
  assert.equal(view.calls, 10);
});

test("a sleep flip starts a bounded fast window, while initial sleep does not", async (t) => {
  const view = mount(t, awake);
  await view.flush();
  view.setStatus(asleep);
  await view.advance(60_000);
  assert.equal(view.calls, 2);
  await view.advance(120_000);
  assert.equal(view.calls, 10);
  await view.advance(60_000);
  assert.equal(view.calls, 11);
});

test("starting polls fast, then settles after the boot transition window", async (t) => {
  const view = mount(t, { ...awake, status: "starting" });
  await view.flush();
  await view.advance(60_000);
  assert.equal(view.calls, 5);
  view.setStatus(awake);
  await view.advance(15_000);
  assert.equal(view.value.starting, false);
  await view.advance(120_000);
  const settled = view.calls;
  await view.advance(45_000);
  assert.equal(view.calls, settled);
  await view.advance(15_000);
  assert.equal(view.calls, settled + 1);
});

test("hidden tabs spend no polling reads and catch up when visible", async (t) => {
  const view = mount(t, asleep);
  view.visible(false);
  await view.flush();
  await view.advance(300_000);
  assert.equal(view.calls, 0);
  view.visible(true); await view.flush();
  assert.equal(view.calls, 1);
  view.visible(false); view.visible(true); await view.flush();
  assert.equal(view.calls, 1);
});

test("switching computers gets an immediate read even inside the throttle window", async (t) => {
  const view = mount(t, asleep);
  await view.flush();
  view.switchComputer(awake);
  await view.flush();
  assert.equal(view.calls, 2);
  assert.equal(view.value.sleeping, false);
});
