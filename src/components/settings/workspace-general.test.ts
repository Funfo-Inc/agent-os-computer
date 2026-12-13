import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = { type: string; props: Record<string, unknown> };
const source = ts.transpileModule(readFileSync(new URL("./workspace-general.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function mount(component: "AgentComputerIdentity" | "AgentComputerManagement", role: "owner" | "admin" | "member", localEdition = false) {
  const slots: unknown[] = [];
  let cursor = 0;
  let fail = false;
  const requests: Array<{ url: string; method: string; body?: string }> = [];
  const renamed: string[] = [];
  const navigations: string[] = [];
  const react = {
    useState(initial: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (next: unknown) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
    },
    useRef(initial: unknown) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useEffect() {}, useId: () => "name",
  };
  const jsx = (type: string, props: Element["props"]) => ({ type, props });
  const names = (keys: string[]) => Object.fromEntries(keys.map(key => [key, key]));
  const modules: Record<string, unknown> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" }, "lucide-react": {},
    "@/components/agent-art/agent-computer-mark": names(["AgentComputerMark"]),
    "@/components/ui/button": names(["Button"]), "@/components/ui/input": names(["Input"]),
    "@/components/ui/dialog": names(["Dialog", "DialogContent", "DialogDescription", "DialogFooter", "DialogHeader", "DialogTitle"]),
    "@/components/ui/tooltip": names(["Tooltip", "TooltipContent", "TooltipTrigger"]),
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/local-edition": { isLocalEdition: () => localEdition },
    "@/lib/api/workspace-fetch": { useWorkspaceApi: () => async (url: string, init: { method: string; body?: string }) => {
      requests.push({ url, ...init });
      return fail ? Response.json({ error: "Name update failed" }, { status: 503 }) : Response.json({ ok: true });
    } },
  };
  const exports = {} as Record<string, (props: unknown) => Element>;
  runInNewContext(source, { exports, Error, window: { location: { assign: (url: string) => navigations.push(url) } },
    require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  function render() {
    cursor = 0;
    return exports[component]({ tenant: { id: "selected-computer", name: "My computer", slug: "selected" }, role, status: null,
      onRenamed: async (name: string) => { renamed.push(name); } });
  }
  function walk(node: unknown, predicate: (element: Element) => boolean): Element | undefined {
    if (Array.isArray(node)) return node.map(child => walk(child, predicate)).find(Boolean);
    if (!node || typeof node !== "object" || !("props" in node)) return;
    const element = node as Element;
    return predicate(element) ? element : walk(element.props.children, predicate);
  }
  const find = (type: string, prop?: string, value?: unknown) => walk(render(), element => element.type === type && (!prop || element.props[prop] === value))!;
  return { requests, renamed, navigations, find, fail: () => { fail = true; },
    input(value: string) { (find("Input").props.onChange as (event: unknown) => void)({ target: { value } }); },
    async save() { (find("form").props.onSubmit as (event: unknown) => void)({ preventDefault() {} }); await new Promise(setImmediate); },
    async destroy() { (find("Button", "variant", "destructive").props.onClick as () => void)(); await new Promise(setImmediate); },
  };
}

test("rename targets the selected computer, trims the name, and updates shared identity only after success", async () => {
  for (const role of ["owner", "admin"] as const) {
    const view = mount("AgentComputerIdentity", role);
    view.input("  Team computer  ");
    await view.save();
    assert.deepEqual(view.requests.map(({ url, method, body }) => ({ url, method, body: JSON.parse(body!) })), [
      { url: "/api/admin/tenants/selected-computer", method: "PATCH", body: { name: "Team computer" } },
    ]);
    assert.deepEqual(view.renamed, ["Team computer"]);
  }
  const failed = mount("AgentComputerIdentity", "owner");
  failed.input("New name"); failed.fail(); await failed.save();
  assert.deepEqual(failed.renamed, []);
  assert.equal(failed.find("p", "role", "alert").props.children, "Name update failed");
});

test("members cannot rename and invalid names never reach the API", async () => {
  for (const [role, name] of [["member", "New name"], ["owner", "   "], ["admin", "x".repeat(65)]] as const) {
    const view = mount("AgentComputerIdentity", role);
    view.input(name); await view.save();
    assert.deepEqual(view.requests, [], `${role}: ${name}`);
  }
});

test("deletion requires the owner and the exact confirmation phrase", async () => {
  for (const role of ["member", "admin", "owner"] as const) {
    const view = mount("AgentComputerManagement", role);
    view.input("destroy agent computer "); await view.destroy();
    assert.deepEqual(view.requests, []);
    view.input("destroy agent computer"); await view.destroy();
    if (role === "owner") {
      assert.deepEqual(view.requests, [{ url: "/api/admin/tenants/selected-computer", method: "DELETE" }]);
      assert.deepEqual(view.navigations, ["/app"]);
    } else {
      assert.deepEqual(view.requests, []);
      assert.deepEqual(view.navigations, []);
    }
  }
});

test("a local edition shows the name and Rename, without the role or the address", () => {
  const cloud = mount("AgentComputerIdentity", "owner");
  assert.ok(cloud.find("code"), "the cloud app shows the address");
  const local = mount("AgentComputerIdentity", "owner", true);
  assert.equal(local.find("code"), undefined);
  assert.equal(local.find("h2").props.children, "My computer");
  assert.ok(local.find("Button", "variant", "ghost"), "Rename stays");
});
