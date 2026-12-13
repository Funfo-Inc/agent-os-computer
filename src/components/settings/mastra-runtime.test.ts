import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { PROVIDER_BUSY_CHANGE_ERROR } from "@/lib/runtime/provider-busy";

type Element = { type: string | { name: string }; props: Record<string, unknown> };
const source = ts.transpileModule(
  readFileSync(new URL("./mastra-runtime.tsx", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
).outputText;

function mount(role: "owner" | "admin" | "member" = "owner") {
  const tenant = { id: "tenant", slug: "computer", status: "active" };
  const slots: unknown[] = [];
  let cursor = 0;
  let refuseUpdate = true;
  let failVersion = false;
  const calls: string[] = [];
  const apiFetch = async (url: string) => {
    calls.push(url);
    if (url.endsWith("/runtime/update")) return refuseUpdate
      ? Response.json({ error: PROVIDER_BUSY_CHANGE_ERROR }, { status: 503 })
      : Response.json({ ok: true });
    if (url.endsWith("/runtime/version")) return failVersion
      ? Response.json({ error: "Version unavailable" }, { status: 503 })
      : Response.json({ current: { runtime_update_status: "idle", runtime_update_error: null }, latest: { version: "new" }, updateAvailable: true });
    if (url === "/api/admin/tenants") return Response.json({ tenants: [tenant] });
    if (url === "/api/admin/tenants/tenant") return Response.json({ tenant, live: { status: "completed", instances: 1 } });
    throw new Error(`Unexpected URL: ${url}`);
  };
  const react = {
    useState(initial: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (update: unknown) => { slots[i] = typeof update === "function" ? update(slots[i]) : update; }];
    },
    useRef(initial: unknown) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useCallback: (fn: unknown) => fn,
    // Drive user actions explicitly; background effects are irrelevant here.
    useEffect() {},
  };
  const jsx = (type: Element["type"], props: Element["props"]) => ({ type, props });
  const modules: Record<string, unknown> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "lucide-react": {},
    "@/components/settings/settings-page": { SettingsPage: "SettingsPage", SettingsRefreshButton: "SettingsRefreshButton" },
    "@/components/settings/audio-input": { AudioInputSettings: "AudioInputSettings" },
    "@/components/runtime/runtime-create-form": {},
    "@/components/ui/button": {}, "@/components/ui/dialog": {}, "@/components/ui/skeleton": {},
    "@/lib/api/workspace-fetch": { useWorkspaceApi: () => apiFetch, useWorkspaceSlug: () => "computer" },
    "@/lib/i18n": { useT: () => (s: string) => s },
    "@/lib/local-edition": { isLocalEdition: () => false },
    "@/lib/api/provision-stream": {}, "@/lib/utils": {},
    "@/components/settings/mastra-runtime-card": { RuntimeCard: "RuntimeCard", pickHealth: () => null, imageTag: () => null },
    "@/lib/runtime/update-guard": {}, "@/components/settings/runtime-sleep": {},
    "@/components/settings/runtime-release-notes": { RuntimeReleaseNotes: "RuntimeReleaseNotes" },
    "@/components/settings/runtime-auto-update": { RuntimeAutoUpdateSetting: "RuntimeAutoUpdateSetting" },
    "@/components/settings/runtime-size": { useRuntimeSize: () => ({ state: { supported: true }, loading: false, error: null }) },
    "@/components/settings/workspace-general": {},
    "@/components/settings/use-active-workspace": { useActiveWorkspace: () => ({ activeId: "tenant", activeRole: role, refresh: async () => {} }) },
    "@/components/settings/use-runtime-update-available": { useSyncRuntimeUpdateAvailable: () => {} },
  };
  const exports = {} as { MastraRuntimeSettings: () => Element };
  runInNewContext(source, { exports, Error, fetch: apiFetch, require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  function find(node: unknown, name: string): Element | undefined {
    if (Array.isArray(node)) return node.map((item) => find(item, name)).find(Boolean);
    if (!node || typeof node !== "object" || !("props" in node)) return;
    const element = node as Element;
    if ((typeof element.type === "string" ? element.type : element.type?.name) === name) return element;
    return find(element.props.children, name);
  }
  function render() { cursor = 0; return exports.MastraRuntimeSettings(); }
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return {
    calls,
    get card() { return find(render(), "RuntimeCard")!.props; },
    allowUpdate() { refuseUpdate = false; },
    failVersion() { failVersion = true; },
    async refresh() {
      const button = find(render().props.actions, "SettingsRefreshButton")!;
      (button.props.onClick as () => void)();
      await flush();
    },
    async update() {
      (find(render(), "RuntimeCard")!.props.onUpdateRuntime as () => void)();
      (find(render(), "UpdateRuntimeDialog")!.props.onConfirm as () => void)();
      await flush();
    },
  };
}

test("a refused update stays visible after the version refresh and clears on the next attempt", async () => {
  const view = mount();
  await view.refresh();
  await view.update();
  assert.ok(view.calls.includes("/api/admin/tenants/tenant/runtime/version"));
  assert.equal(view.card.updateActionError, PROVIDER_BUSY_CHANGE_ERROR);
  assert.equal(view.card.versionError, null);
  await view.refresh();
  assert.equal(view.card.updateActionError, PROVIDER_BUSY_CHANGE_ERROR);
  view.allowUpdate();
  await view.update();
  assert.equal(view.card.updateActionError, null);
});

test("a failed version refresh cannot replace the update refusal", async () => {
  const view = mount();
  await view.refresh();
  view.failVersion();
  await view.update();
  assert.equal(view.card.updateActionError, PROVIDER_BUSY_CHANGE_ERROR);
  assert.equal(view.card.versionError, "Version unavailable");
});


test("the overview keeps mutation permissions distinct for owners, admins, and members", async () => {
  for (const role of ["owner", "admin", "member"] as const) {
    const view = mount(role);
    await view.refresh();
    assert.equal(view.card.canResize, role === "owner", role);
    assert.equal(view.card.canRestartRuntime, role !== "member", role);
    assert.equal(view.card.canCleanupStorage, role !== "member", role);
    assert.equal(view.card.canUpdateRuntime, role !== "member", role);
    const automaticUpdates = view.card.automaticUpdates as Element;
    assert.equal(automaticUpdates.props.canManage, role !== "member", role);
    assert.equal(automaticUpdates.props.tenantId, "tenant");
  }
});
