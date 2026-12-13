import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as updateGuard from "@/lib/runtime/update-guard";
import * as imageVersions from "@/lib/api/runtime-images-shared";

type Element = { type: unknown; props: Record<string, unknown> };
const source = ts.transpileModule(readFileSync(new URL("./mastra-runtime-card.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function render(currentRef: string, latestRef: string, {
  updateAvailable = false, failed = false, local = false, activeWork, macSize = null,
}: { updateAvailable?: boolean; failed?: boolean; local?: boolean; activeWork?: updateGuard.ActiveWork; macSize?: unknown } = {}) {
  const jsx = (type: unknown, props: Element["props"]) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: { useState: (initial: unknown) => [initial, () => {}] },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "lucide-react": {},
    "@/components/agent-art/agent-avatar": {},
    "@/components/local/local-update-settings": {
      LocalUpdateLine: "LocalUpdateLine", LocalUpdateCheckButton: "LocalUpdateCheckButton", LocalUpdateDetails: "LocalUpdateDetails",
    },
    "@/components/settings/cloud-storage-meter": {},
    "@/components/settings/mac-coding-folders": { MacCodingFoldersCard: "MacCodingFoldersCard" },
    "@/components/settings/mac-permissions": { MacPermissionsCard: "MacPermissionsCard" },
    "@/components/settings/mac-remote-access": { MacRemoteAccessCard: "MacRemoteAccessCard" },
    "@/components/settings/mac-size": { MacSizeCard: "MacSizeCard", useMacSize: () => ({ size: macSize }) },
    "@/components/settings/release-history": {},
    "@/components/settings/runtime-release-notes": {},
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/dialog": {}, "@/components/ui/skeleton": {}, "@/components/ui/tooltip": {},
    "@/lib/api/runtime-images-shared": imageVersions,
    "@/lib/i18n": { useT: () => (s: string, params?: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, key) => params?.[key] ?? key) },
    "@/lib/local-edition": { isLocalEdition: () => local },
    "@/lib/runtime/update-guard": updateGuard,
    "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
  };
  const exports = {} as { RuntimeCard: (props: unknown) => Element };
  runInNewContext(source, { exports, require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  const tree = exports.RuntimeCard({
    compute: "CloudCompute",
    tenant: { status: "active", runtime_provider: "cloud", runtime_image_ref: "image:0.287.0" },
    runtimeVersion: {
      current: { image_ref: currentRef, runtime_update_status: failed ? "failed" : "success" },
      latest: { image_ref: latestRef }, updateAvailable, activeWork,
    },
    canUpdateRuntime: true,
  });
  function elements(node: unknown): Element[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!node || typeof node !== "object" || !("props" in node)) return [];
    const element = node as Element;
    return [element, ...elements(element.props.children)];
  }
  const all = elements(tree);
  return { text: JSON.stringify(tree), buttons: all.filter((e) => e.type === "Button") };
}

test("a newer live version replaces upgrade and retry actions with a test-version explanation", () => {
  for (const failed of [false, true]) {
    // Also protect against an old API's updateAvailable=true during deployment.
    const view = render("example/image:0.293.0-a01b331", "ghcr.io/example/image:0.288.0-5ebece5", { failed, updateAvailable: true });
    assert.match(view.text, /Test version/);
    assert.match(view.text, /Newer than the current release \(0\.288\.0\)\./);
    assert.doesNotMatch(view.text, /Update available|"Update"|Retry update|Up to date/);
  }
});

test("normal upgrades and same-version failure recovery keep their enabled action", () => {
  const target = "ghcr.io/example/image:0.293.0-a01b331";
  for (const [current, options, label] of [
    ["image:0.288.0", { updateAvailable: true }, '"Update"'],
    ["example/image:0.293.0-a01b331", { failed: true }, "Retry update"],
  ] as const) {
    const view = render(current, target, options);
    assert.doesNotMatch(view.text, /Test version/);
    const action = view.buttons.find((button) => JSON.stringify(button.props.children).includes(label));
    assert.ok(action);
    assert.equal(action.props.disabled, false);
  }
  assert.match(render("example/image:0.293.0-a01b331", target).text, /Up to date/);
});

test("local editions keep cloud release status out of the card", () => {
  assert.doesNotMatch(render("image:0.293.0", "image:0.288.0", { local: true }).text, /Test version|Update available|Up to date/);
});

test("a local edition shows the Mac app's own update, and the cloud never does", () => {
  // The Mac app updates as a whole release, from its own section. "Update"
  // replaces the agent computer's image, which a Mac cannot do by itself.
  const local = render("image:0.288.0", "image:0.293.0", { local: true, updateAvailable: true });
  assert.match(local.text, /LocalUpdateLine/);
  assert.match(local.text, /LocalUpdateCheckButton/);
  assert.match(local.text, /LocalUpdateDetails/);
  assert.doesNotMatch(local.text, /"Update"/);
  const cloud = render("image:0.288.0", "image:0.293.0", { updateAvailable: true });
  assert.doesNotMatch(cloud.text, /LocalUpdate/);
  assert.match(cloud.text, /"Update"/);
});

test("a busy computer shows the whole-computer run count outside the update button", () => {
  for (const [onBox, label] of [[1, "1 run"], [4, "4 runs"]] as const) {
    const view = render("image:0.288.0", "image:0.293.0", {
      updateAvailable: true, activeWork: { runs: 1, tasks: 0, onBox },
    });
    assert.ok(view.text.includes(label + " in progress on this computer"));
    const action = view.buttons.find((button) => JSON.stringify(button.props.children).includes('"Update"'));
    assert.ok(action);
    const children = action.props.children as unknown[];
    assert.equal(children.length, 2);
    assert.equal(children[1], "Update");
  }
});

test("the Mac app's size takes the cloud compute card's place, beside local storage", () => {
  const size = { running: { cpus: 4, memoryGb: 6 } };
  const mac = render("image:0.288.0", "image:0.293.0", { local: true, macSize: size });
  assert.match(mac.text, /MacSizeCard/);
  assert.doesNotMatch(mac.text, /CloudCompute/);
  assert.match(mac.text, /@md\/agent:grid-cols-2/);
  // A Mac app from before sizes (or `local/up.sh`): local storage alone, full width.
  const older = render("image:0.288.0", "image:0.293.0", { local: true });
  assert.doesNotMatch(older.text, /CloudCompute/);
  assert.doesNotMatch(older.text.split("Local storage")[0], /grid-cols-2/);
  const cloud = render("image:0.288.0", "image:0.293.0", { macSize: size });
  assert.match(cloud.text, /CloudCompute/);
  assert.doesNotMatch(cloud.text, /"MacSizeCard"/);
});
