import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { minimumCloudStorageCapGb } from "./cloud-usage-core";

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const jsonError = (message: string, status: number) => Response.json({ error: message }, { status });

function route(path: string, modules: Record<string, unknown>) {
  const source = readFileSync(`src/app/api/${path}/route.ts`, "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: Record<string, Handler> = {};
  runInNewContext(compiled.outputText, { exports, Response, Request, console, require: (id: string) => {
    if (id === "next/server") return { NextResponse: { json: Response.json } };
    assert.ok(id in modules, `Unexpected dependency ${id}`);
    return modules[id];
  } });
  return exports;
}

test("quota changes use total cloud usage and fail closed when measurement fails", async () => {
  for (const usedBytes of [9.46 * 1024 ** 3, null]) {
    let writes = 0;
    const api = route("admin/tenants/[tenantId]/runtime/size", {
      "@/lib/runtime/driver-registry": { runtimeProviderCan: () => true, runtimeSizeDefaults: () => ({ volumeGb: 10 }) },
      "@/lib/api/tenant-route-guard": { jsonError, requireTenantMember: async (_id: string, role: string) => {
        assert.equal(role, "owner"); return { ok: true };
      } },
      "@/lib/runtime/capacity": {},
      "@/lib/runtime/client": {},
      "@/lib/runtime/provider-busy": {},
      "@/lib/runtime/plans": { RUNTIME_PLANS: [], RUNTIME_STORAGE_OPTIONS_GB: [10, 50], DRIVE_STORAGE_OPTIONS_GB: [5, 50] },
      "@/lib/supabase/server": { supabaseAdmin: () => { writes++; throw new Error("Unexpected write"); } },
      "@/lib/storage/cloud-usage": { loadCloudStorage: async () => ({ usedBytes }) },
      "@/lib/storage/cloud-usage-core": { minimumCloudStorageCapGb },
    });
    const response = await api.POST(new Request("https://example.test", { method: "POST", body: JSON.stringify({ driveCapGb: 5 }) }), { params: Promise.resolve({ tenantId: "tenant-a" }) });
    assert.equal(response.status, usedBytes === null ? 503 : 400);
    assert.equal(writes, 0);
  }
});
