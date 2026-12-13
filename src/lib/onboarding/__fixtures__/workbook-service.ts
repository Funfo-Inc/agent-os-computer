import assert from "node:assert/strict";
import { onboardingBudgetRows } from "../copy";
import { budgetSnapshot } from "../workbook-contract";
import { officeWorkbook } from "./workbook";
import { database, initial } from "./database";

export async function createWorkbookFixture() {
  const { createOnboardingWorkbookService } = await import("../workbook");
  const db = database(initial());
  const threads = new Map<string, { id: string; resourceId: string }>();
  const runs = new Map<
    string,
    { runId: string; agentSlug: string; status: string }
  >();
  const calls: Array<{ path: string; body?: Record<string, unknown> }> = [];
  let lostEnqueue = false;
  let putFails = false;
  let puts = 0;
  let execs = 0;
  const scheduled: Array<() => Promise<void>> = [];
  const service = createOnboardingWorkbookService({
    admin: () => db.admin,
    bucket: () => "private-bucket",
    schedule: (task: () => Promise<void>) => {
      scheduled.push(task);
    },
    runtimeFetch: async (_tenant: string, path: string, init?: RequestInit) => {
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      calls.push({ path, body });
      let response: Response;
      if (path.includes("/rows?"))
        response = Response.json({ rows: onboardingBudgetRows("en") });
      else if (path.startsWith("/api/memory/threads/")) {
        const id = path.split("/").at(-1)!.split("?")[0]!;
        response = threads.has(id)
          ? Response.json(threads.get(id))
          : new Response(null, { status: 404 });
      } else if (path.startsWith("/api/memory/threads?")) {
        const id = String(body!.threadId);
        assert.ok(
          !threads.has(id),
          "retry must not recreate a known memory thread",
        );
        threads.set(id, { id, resourceId: String(body!.resourceId) });
        response = Response.json(threads.get(id));
      } else if (path === "/admin/background-runs") {
        const id = String(body!.runId);
        assert.ok(
          !runs.has(id),
          "lost enqueue must be recovered by probing the same run",
        );
        runs.set(id, {
          runId: id,
          agentSlug: String(body!.agentSlug),
          status: "running",
        });
        if (lostEnqueue) {
          lostEnqueue = false;
          throw new Error("private provider error");
        }
        response = Response.json({ run: runs.get(id) });
      } else if (path.startsWith("/admin/background-runs/")) {
        const run = runs.get(path.split("/").at(-1)!);
        response = run
          ? Response.json({ run })
          : new Response(null, { status: 404 });
      } else throw new Error(`unexpected path ${path}`);
      return { response };
    },
    exec: async () => {
      execs++;
      return {
        exitCode: 0,
        stdout: officeWorkbook(
          db.row().generation_snapshot as ReturnType<typeof budgetSnapshot>,
        ).toString("base64"),
        stderr: "",
      };
    },
    put: async () => {
      puts++;
      if (putFails) {
        putFails = false;
        throw new Error("private R2 error");
      }
      return { etag: "etag" };
    },
  } as unknown as Parameters<typeof createOnboardingWorkbookService>[0]);
  return {
    db,
    service,
    calls,
    runs,
    scheduled,
    loseEnqueue: () => {
      lostEnqueue = true;
    },
    failPut: () => {
      putFails = true;
    },
    get puts() {
      return puts;
    },
    get execs() {
      return execs;
    },
  };
}
