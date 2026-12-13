import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import { translate } from "@/lib/i18n/translate";
import * as sizeStatus from "@/lib/local/size-status";
import * as updateGuard from "@/lib/runtime/update-guard";

/**
 * The Mac size card's copy, drawn through the real dictionary: the size is
 * the VM's configured limit (virtual CPUs), the Mac's own hardware is a row of
 * its own, and the card says what the limit leaves out (the app itself, and
 * Claude Code or Codex in a folder on the Mac).
 */

type Element = { type: unknown; props: Record<string, unknown> };
const source = ts.transpileModule(readFileSync(new URL("./mac-size.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

// A 14-core, 24 GB Mac at the standard size.
const size: sizeStatus.LocalSizeStatus = {
  running: { cpus: 4, memoryGb: 6 },
  next: { cpus: 4, memoryGb: 6 },
  source: "standard",
  standard: { cpus: 4, memoryGb: 6 },
  options: [{ cpus: 4, memoryGb: 6 }, { cpus: 6, memoryGb: 8 }, { cpus: 6, memoryGb: 12 }],
  mac: { cpus: 14, memoryGb: 24 },
  computerMemoryGb: 4,
  nextComputerMemoryGb: 4,
  keptForTheRestGb: 2,
};

/** The card's text in `locale`; with `dialog`, the "Change size" dialog is open. */
function render(locale: string, dialog = false): string {
  const jsx = (type: unknown, props: Element["props"]) => ({ type, props });
  const modules: Record<string, unknown> = {
    // The card's only boolean state is whether the dialog is open.
    react: { useState: (initial: unknown) => [initial === false ? dialog : initial, () => {}] },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "lucide-react": { Cpu: "Cpu", Loader2: "Loader2", RotateCcw: "RotateCcw" },
    "@tanstack/react-query": {},
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/dialog": {
      Dialog: "Dialog", DialogContent: "DialogContent", DialogDescription: "DialogDescription",
      DialogFooter: "DialogFooter", DialogHeader: "DialogHeader", DialogTitle: "DialogTitle",
    },
    "@/lib/i18n": { useT: () => (key: string, values?: Record<string, number>) => translate(locale, key, values) },
    "@/lib/local-edition": { isLocalEdition: () => true },
    "@/lib/local/size-status": sizeStatus,
    "@/lib/runtime/update-guard": updateGuard,
    "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
  };
  const exports = {} as { MacSizeCard: (props: unknown) => unknown };
  runInNewContext(source, { exports, require(id: string) { assert.ok(id in modules, id); return modules[id]; } });
  const state = {
    size, canChange: true, pending: null, restarting: false, running: 0, error: null,
    choose: async () => true, restart: async () => true,
  };
  // The card's own pieces (the size label, the dialog) are drawn; the UI kit stays a name.
  function text(node: unknown): string {
    if (Array.isArray(node)) return node.map(text).join(" ");
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (!node || typeof node !== "object" || !("props" in node)) return "";
    const element = node as Element;
    if (typeof element.type === "function") return text((element.type as (props: unknown) => unknown)(element.props));
    return text(element.props.children);
  }
  return text(exports.MacSizeCard({ state }));
}

test("the card shows the VM's configured limit, this Mac's hardware apart, and what the limit leaves out", () => {
  const en = render("en");
  assert.match(en, /Agent computer size/);
  assert.doesNotMatch(en, /Compute/);
  assert.match(en, /Configured limit 4 virtual CPUs · 6 GB memory/);
  assert.match(en, /This Mac 14 CPUs · 24 GB memory/);
  assert.match(en, /not a live usage reading/);
  assert.match(en, /doesn't limit the Agent OS app itself or Claude Code and Codex when they work in a folder you select on this Mac/);

  const ja = render("ja");
  assert.match(ja, /エージェントコンピューターのサイズ/);
  assert.match(ja, /設定上限 仮想 CPU 4 個・メモリ 6 GB/);
  assert.match(ja, /この Mac CPU 14 個 · メモリ 24 GB/);
  assert.match(ja, /現在の使用量ではありません/);

  const zh = render("zh-CN");
  assert.match(zh, /智能体电脑规格/);
  assert.match(zh, /配置上限 4 个虚拟 CPU · 6 GB 内存/);
  assert.match(zh, /此 Mac 14 个 CPU · 24 GB 内存/);
  assert.match(zh, /并非实时用量/);
});

test("the size dialog scopes memory to the VM: half the Mac is a cap on the VM, coding in a Mac folder is outside it", () => {
  const en = render("en", true);
  assert.doesNotMatch(en, /coding runs/);
  assert.doesNotMatch(en, /your other apps keep the rest/);
  assert.match(en, /run outside the virtual machine, so this size doesn't limit them/);
  assert.match(en, /You can allocate up to half of this Mac's memory \(12 GB\) to the virtual machine\./);
  assert.match(en, /6 virtual CPUs · 12 GB memory/);
  assert.match(en, /Up to 10 GB for agents/);

  const ja = render("ja", true);
  assert.match(ja, /この Mac のメモリーの半分（12 GB）までです/);
  assert.match(ja, /エージェント用に最大 10 GB/);
  assert.match(ja, /仮想マシンの外で動くため/);

  const zh = render("zh-CN", true);
  assert.match(zh, /一半的内存（12 GB）分配给虚拟机/);
  assert.match(zh, /智能体最多可用 10 GB/);
  assert.match(zh, /运行在虚拟机之外/);
});
