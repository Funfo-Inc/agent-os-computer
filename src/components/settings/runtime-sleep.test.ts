import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as channels from "@/lib/runtime/always-on-channels";
import * as sleepSchedule from "@/lib/runtime/sleep-schedule";
import type { SleepChannelImpact } from "@/lib/runtime/always-on-channels";

type Element = { type: string | ((props: Record<string, unknown>) => Element); props: Record<string, unknown> };
const impactSource = ts.transpileModule(readFileSync(new URL("./runtime-sleep-impact.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const source = ts.transpileModule(readFileSync(new URL("./runtime-sleep.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const emptyImpact: SleepChannelImpact = { agents: [], privateAgentCount: 0 };
const connected: SleepChannelImpact = { agents: [
  { slug: "support", name: "Support", channels: [{ platform: "lark", status: "active" }, { platform: "wechat", status: "active" }] },
  { slug: "assistant", name: "Assistant", channels: [{ platform: "discord", status: "active" }] },
  { slug: "reception", name: "Reception", channels: [{ platform: "voice", status: "active" }] },
], privateAgentCount: 0 };


function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...elements(typeof element.type === "function" ? element.type(element.props) : element.props.children)];
}
function text(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  const element = node as Element;
  return text(typeof element.type === "function" ? element.type(element.props) : element.props.children);
}

function mount(impact = connected, options: { autoSleepEnabled?: boolean; canManage?: boolean; saving?: boolean } = {}) {
  const slots: unknown[] = [];
  let cursor = 0;
  let latest = impact;
  let checkFails = false;
  let saveWorks = true;
  const saves: sleepSchedule.SleepSettings[] = [];
  const react = {
    useId: () => "sleep-form",
    useState(initial: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (update: unknown) => { slots[i] = typeof update === "function" ? update(slots[i]) : update; }];
    },
    useEffect() {},
  };
  const jsx = (type: Element["type"], props: Element["props"]) => ({ type, props });
  const modules: Record<string, unknown> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx }, "lucide-react": {},
    "@/components/ui/skeleton": {},
    "@/components/agent-art/agent-avatar": { AgentAvatar: "AgentAvatar" },
    "@/components/chat/channel-platform-icon": { ChannelPlatformLogo: "ChannelPlatformLogo" },
    "@/components/settings/time-zone-select": { TimeZoneSelect: "TimeZoneSelect" },
    "@/lib/runtime/always-on-channels": channels,
    "@/components/ui/button": { Button: "Button" }, "@/components/ui/input": { Input: "Input" },
    "@/components/ui/dialog": Object.fromEntries(["Dialog", "DialogContent", "DialogDescription", "DialogFooter", "DialogHeader", "DialogTitle"].map((name) => [name, name])),
    "@/lib/api/workspace-fetch": {}, "@/lib/i18n": { useT: () => (s: string) => s },
    "@/lib/runtime/sleep-schedule": sleepSchedule, "@/lib/utils": { cn: (...values: unknown[]) => values.filter(Boolean).join(" ") },
  };
  const impactExports = {};
  runInNewContext(impactSource, { exports: impactExports, require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  modules["@/components/settings/runtime-sleep-impact"] = impactExports;
  const exports = {} as { RuntimeSleepForm: (props: unknown) => Element };
  runInNewContext(source, { exports, Intl, require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  function render() {
    cursor = 0;
    return exports.RuntimeSleepForm({
      settings: { autoSleepEnabled: options.autoSleepEnabled ?? false, schedule: null, scheduleSupported: true, idleMinutes: 30, channelImpact: impact },
      canManage: options.canManage ?? true, saving: options.saving ?? false,
      onSave: async (next: sleepSchedule.SleepSettings) => { saves.push(next); return saveWorks; },
      onCheckChannelImpact: async () => { if (checkFails) throw new Error("Unavailable"); return latest; },
    });
  }
  const find = (predicate: (element: Element) => boolean) => elements(render()).find(predicate)!;
  const click = async (element: Element) => { (element.props.onClick as () => void)(); await new Promise<void>((resolve) => setImmediate(resolve)); };
  return {
    saves,
    get confirming() { return !elements(render()).some((e) => e.type === "form"); },
    get confirmStep() { return text(render()); },
    get nestedDialogs() { return elements(render()).filter((e) => e.type === "Dialog").length; },
    get modeChecked() { return (find((e) => e.type === "input" && e.props.checked === true).props.value as string); },
    get warning() { return text(find((e) => e.type === "section" && e.props["aria-label"] === "Channel availability")); },
    get error() { return text(find((e) => e.props.role === "alert")); },
    select(mode: string) { (find((e) => e.type === "input" && e.props.value === mode).props.onChange as () => void)(); },
    async submit() { await (find((e) => e.type === "form").props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault() {} }); await new Promise<void>((resolve) => setImmediate(resolve)); },
    async confirm() { await click(find((e) => e.type === "Button" && text(e) !== "Back")); },
    async back() { await click(find((e) => e.type === "Button" && text(e) === "Back")); },
    refreshWith(value: SleepChannelImpact) { latest = value; },
    failCheck() { checkFails = true; },
    failSave() { saveWorks = false; },
  };
}

test("auto-sleep and working hours name affected agents and only save after confirmation", async () => {
  for (const mode of ["idle", "schedule"]) {
    const view = mount();
    assert.match(view.warning, /These channels need Always on/);
    view.select(mode);
    assert.match(view.warning, /Support.*Lark/);
    assert.match(view.warning, /Assistant.*Discord/);
    assert.match(view.warning, /Messages and calls on these channels cannot wake the agent computer/);
    await view.submit();
    assert.equal(view.confirming, true);
    assert.equal(view.saves.length, 0);
    await view.back();
    assert.equal(view.confirming, false);
    assert.equal(view.modeChecked, mode, "Back keeps the draft");
    assert.equal(view.saves.length, 0);
    await view.submit();
    await view.confirm();
    assert.equal(view.saves.length, 1);
    assert.equal(view.saves[0].autoSleepEnabled, true);
    assert.equal(Boolean(view.saves[0].schedule), mode === "schedule");
  }
});

test("the save check catches newly connected channels and drops disconnected ones", async () => {
  const view = mount(emptyImpact);
  view.select("idle");
  view.refreshWith(connected);
  await view.submit();
  assert.equal(view.confirming, true);
  assert.match(view.warning, /Support.*Lark/);
  assert.equal(view.saves.length, 0);
  await view.back();
  view.refreshWith(emptyImpact);
  await view.submit();
  assert.equal(view.confirming, false);
  assert.equal(view.warning, "");
  assert.equal(view.saves.length, 1);
});

test("a failed connection check cannot silently enable sleep", async () => {
  const view = mount(emptyImpact);
  view.select("idle");
  view.failCheck();
  await view.submit();
  assert.equal(view.saves.length, 0);
  assert.equal(view.confirming, false);
  assert.match(view.error, /Could not check affected channels/);
});

test("private-only connections still require confirmation without exposing identities", async () => {
  const view = mount({ agents: [], privateAgentCount: 1 });
  view.select("idle");
  assert.match(view.warning, /1 other private agent/);
  assert.doesNotMatch(view.warning, /Support|Assistant/);
  await view.submit();
  assert.equal(view.confirming, true);
  assert.equal(view.saves.length, 0);
});

test("the warning remains for an already sleeping policy and always-on keeps its cost confirmation", async () => {
  const view = mount(connected, { autoSleepEnabled: true });
  assert.match(view.warning, /Support.*Lark/);
  view.select("always");
  assert.match(view.warning, /These channels need Always on/);
  await view.submit();
  assert.equal(view.confirming, true);
  assert.match(view.confirmStep, /billed at a higher rate/);
  await view.confirm();
  assert.equal(view.saves[0].autoSleepEnabled, false);
});

test("confirming happens inside the Power dialog, never in a second dialog on top of it", async () => {
  for (const [startsAutoSleeping, mode] of [[true, "always"], [false, "idle"]] as const) {
    const view = mount(connected, { autoSleepEnabled: startsAutoSleeping });
    view.select(mode);
    assert.equal(view.nestedDialogs, 0);
    await view.submit();
    assert.equal(view.confirming, true);
    assert.equal(view.nestedDialogs, 0);
  }
});

test("a save that closes the dialog stays on the confirmation; a failed one returns to the form", async () => {
  const closing = mount(connected, { autoSleepEnabled: true });
  closing.select("always");
  await closing.submit();
  await closing.confirm();
  assert.equal(closing.saves.length, 1);
  assert.equal(closing.confirming, true, "no snap back to the form during the fade-out");

  const failed = mount(connected, { autoSleepEnabled: true });
  failed.select("always");
  failed.failSave();
  await failed.submit();
  await failed.confirm();
  assert.equal(failed.confirming, false);
  assert.equal(failed.modeChecked, "always", "the draft survives so the save can be retried");
});

test("read-only and saving forms cannot submit changes", async () => {
  for (const options of [{ canManage: false }, { saving: true }]) {
    const view = mount(connected, options);
    view.select("idle");
    await view.submit();
    assert.equal(view.saves.length, 0);
    assert.equal(view.confirming, false);
  }
});
