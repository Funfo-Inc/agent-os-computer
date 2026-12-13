import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = { type: string; props: Record<string, unknown> };
const source = ts.transpileModule(readFileSync(new URL("./runtime-auto-update.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function mount({ canManage = true, enabled = true, supported = true, updating = false, updateStatus = "success",
  windowSupported = true, hours = null as unknown } = {}) {
  const slots: unknown[] = [];
  let cursor = 0;
  let refreshToken = 0;
  let failSave = false;
  let pendingSave: (() => void) | null = null;
  let holdSave = false;
  let effects: Array<() => void> = [];
  const writes: unknown[] = [];
  const apiFetch = async (_url: string, options: RequestInit) => {
    if (options.method === "PUT") {
      const body = JSON.parse(String(options.body));
      writes.push(body);
      if (holdSave) await new Promise<void>((resolve) => { pendingSave = resolve; });
      if (failSave) return Response.json({ error: "Save refused" }, { status: 500 });
      if ("autoUpdateEnabled" in body) enabled = body.autoUpdateEnabled;
      if ("updateWindow" in body) hours = body.updateWindow;
    }
    return Response.json({ supported, autoUpdateEnabled: enabled, updateStatus, updateWindowSupported: windowSupported, updateWindow: hours });
  };
  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value: unknown) => { slots[index] = value; }];
    },
    useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useId: () => "auto-update",
    useEffect(effect: () => () => void, deps: unknown[]) {
      const index = cursor++;
      const previous = slots[index] as { deps: unknown[]; cleanup?: () => void } | undefined;
      if (previous && deps.every((dep, i) => dep === previous.deps[i])) return;
      const next = { deps, cleanup: undefined as (() => void) | undefined };
      slots[index] = next;
      effects.push(() => { previous?.cleanup?.(); next.cleanup = effect(); });
    },
  };
  const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
  const modules: Record<string, unknown> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx },
    "lucide-react": { CirclePause: "CirclePause", Loader2: "Loader2" },
    "@/components/ui/skeleton": { Skeleton: "Skeleton" },
    "@/components/settings/runtime-update-window": { RuntimeUpdateWindowRow: "RuntimeUpdateWindowRow" },
    "@/lib/api/workspace-fetch": { useWorkspaceApi: () => apiFetch },
    "@/lib/i18n": { useT: () => (s: string) => s },
    "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
  };
  const exports = {} as { RuntimeAutoUpdateSetting: (props: unknown) => Element | null };
  runInNewContext(source, { exports, Error, AbortController, require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  function render() {
    cursor = 0;
    const tree = exports.RuntimeAutoUpdateSetting({ tenantId: "tenant", canManage, refreshToken, updating });
    const pending = effects; effects = []; pending.forEach((effect) => effect());
    return tree;
  }
  function elements(node: unknown): Element[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!node || typeof node !== "object" || !("props" in node)) return [];
    const element = node as Element;
    return [element, ...elements(element.props.children)];
  }
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const toggle = () => elements(render()).find((e) => e.props.role === "switch")!;
  const hoursRow = () => elements(render()).find((e) => e.type === "RuntimeUpdateWindowRow");
  return {
    render, writes, flush, toggle, hoursRow,
    text: () => JSON.stringify(render()),
    async load() { render(); await flush(); },
    async click() { (toggle().props.onClick as () => void)(); await flush(); },
    failSave() { failSave = true; },
    holdSave() { holdSave = true; },
    async finishSave() { pendingSave?.(); await flush(); },
    async rollbackPin() { enabled = false; updateStatus = "failed"; refreshToken += 1; render(); await flush(); },
  };
}

test("the switch loads its saved state, explains manual updates when pinned, and can be turned back on", async () => {
  const view = mount();
  assert.match(view.text(), /Skeleton/);
  await view.load();
  assert.equal(view.toggle().props["aria-checked"], true);
  await view.click();
  assert.equal(view.toggle().props["aria-checked"], false);
  assert.match(view.text(), /security fixes/);
  assert.match(view.text(), /Manual updates/);
  assert.match(view.text(), /Automatic updates stay off/);
  await view.click();
  assert.equal(view.toggle().props["aria-checked"], true);
  assert.doesNotMatch(view.text(), /Manual updates/);
  assert.deepEqual(view.writes, [{ autoUpdateEnabled: false }, { autoUpdateEnabled: true }]);
});

test("the in-progress reminder only appears for an active manual or automatic update", async () => {
  for (const state of [
    { updating: false, updateStatus: "success", reminder: false },
    { updating: false, updateStatus: "idle", reminder: false },
    { updating: false, updateStatus: "failed", reminder: false },
    { updating: true, updateStatus: "idle", reminder: true },
    { updating: false, updateStatus: "running", reminder: true },
  ]) {
    const view = mount({ enabled: false, ...state });
    await view.load();
    assert.equal(view.text().includes("An update already in progress will finish."), state.reminder, JSON.stringify(state));
  }
});

test("saving waits for acknowledgement and a rejected save retains the previous state", async () => {
  const view = mount({ enabled: false });
  await view.load();
  view.holdSave();
  await view.click();
  assert.equal(view.toggle().props.disabled, true);
  assert.equal(view.toggle().props["aria-checked"], false);
  view.failSave();
  await view.finishSave();
  assert.equal(view.toggle().props["aria-checked"], false);
  assert.equal(view.toggle().props.disabled, false);
  assert.match(view.text(), /Save refused/);
});

test("members see the saved pin with a disabled control and cannot invoke a save", async () => {
  const view = mount({ canManage: false, enabled: false });
  await view.load();
  assert.equal(view.toggle().props.disabled, true);
  assert.equal(view.toggle().props["aria-checked"], false);
  await view.click();
  assert.deepEqual(view.writes, []);
  assert.match(view.text(), /Only an owner or admin/);
});

test("refresh surfaces a rollback pin and its failure notice", async () => {
  const view = mount({ enabled: false });
  await view.load();
  await view.click();
  assert.match(view.text(), /Automatic updates are on\./);
  await view.rollbackPin();
  assert.equal(view.toggle().props["aria-checked"], false);
  assert.match(view.text(), /The last update failed/);
  assert.doesNotMatch(view.text(), /Automatic updates are on\./);
});

test("legacy computers do not show an unsupported switch", async () => {
  const view = mount({ supported: false });
  await view.load();
  assert.equal(view.render(), null);
});

test("the update time row shows only while automatic updates are on and the hours are available", async () => {
  const night = { timeZone: "Asia/Tokyo", startTime: "00:00", endTime: "05:00" };
  const view = mount({ hours: night });
  await view.load();
  assert.deepEqual(view.hoursRow()?.props.hours, night);
  assert.equal(view.hoursRow()?.props.canManage, true);
  await view.click();
  assert.equal(view.hoursRow(), undefined, "hidden while automatic updates are off");

  const unmigrated = mount({ windowSupported: false });
  await unmigrated.load();
  assert.equal(unmigrated.hoursRow(), undefined);

  const member = mount({ canManage: false });
  await member.load();
  assert.equal(member.hoursRow()?.props.canManage, false);
  assert.equal(member.hoursRow()?.props.hours, null);
});

test("saving update hours sends only the hours and shows the saved value", async () => {
  const night = { timeZone: "Asia/Tokyo", startTime: "00:00", endTime: "05:00" };
  const view = mount();
  await view.load();
  const save = view.hoursRow()!.props.onSave as (next: unknown) => Promise<{ ok: boolean }>;
  assert.equal((await save(night)).ok, true);
  await view.flush();
  assert.deepEqual(view.writes, [{ updateWindow: night }]);
  assert.deepEqual(view.hoursRow()?.props.hours, night);
  assert.equal(view.toggle().props["aria-checked"], true, "the switch is untouched");
  assert.match(view.text(), /Update time saved\./);
  view.failSave();
  const refused = await save(null);
  assert.equal(refused.ok, false);
  assert.deepEqual(view.hoursRow()?.props.hours, night, "a refused save keeps the saved hours");
});
