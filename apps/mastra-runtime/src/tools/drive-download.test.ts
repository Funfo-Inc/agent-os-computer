import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  defaultDestination,
  driveDownloadTool,
  MAX_DRIVE_DOWNLOAD_BYTES,
} from "./drive-download";

// Exercises the tool body directly (input, context) the way the agentic loop
// calls it: the control-plane resolve route and the presigned R2 GET are both
// stubbed via global fetch, and the workspace filesystem is a recording fake.

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = "00000000-0000-0000-0000-00000000t3st";
  process.env.FUNFO_GATEWAY_SECRET = "test-secret";
  process.env.APP_URL = "https://app.test";
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const OBJECT_ID = "6a1f5f57-6d5e-4f7a-9c1e-2b9f1a3c4d5e";

function contextWith(entries: Record<string, unknown>, writes: Array<{ path: string; bytes: number }>) {
  const map = new Map(Object.entries(entries));
  return {
    requestContext: { get: (key: string) => map.get(key) },
    workspace: {
      filesystem: {
        writeFile: async (path: string, content: Buffer) => {
          writes.push({ path, bytes: content.byteLength });
        },
      },
    },
  };
}

type Executable = { execute?: unknown };
async function run<T>(tool: Executable, input: unknown, context: unknown): Promise<T> {
  const execute = tool.execute as (input: unknown, context: unknown) => Promise<T>;
  return execute(input, context);
}

function stubRoutes(input: {
  resolveStatus?: number;
  object?: Record<string, unknown>;
  fileBody?: string;
  seen?: Array<{ url: string; body: Record<string, unknown> | null }>;
}) {
  const object = input.object ?? {
    id: OBJECT_ID,
    filename: "report.csv",
    mime_type: "text/csv",
    size_bytes: 12,
  };
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    input.seen?.push({
      url: u,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    });
    if (u.includes("/api/runtime/drive/download")) {
      if (input.resolveStatus && input.resolveStatus !== 200) {
        return new Response(JSON.stringify({ error: "object not found" }), {
          status: input.resolveStatus,
        });
      }
      return new Response(
        JSON.stringify({
          object,
          downloadUrl: "https://r2.test/signed-get",
          downloadUrlExpiresAt: "2026-08-19T00:00:00.000Z",
        }),
        { status: 200 },
      );
    }
    if (u.startsWith("https://r2.test/")) {
      return new Response(input.fileBody ?? "a,b\n1,2\n3,4\n", { status: 200 });
    }
    return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
  }) as typeof fetch;
}

test("drive_download resolves via the control plane as the acting user and writes into the thread workspace", async () => {
  const seen: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  const writes: Array<{ path: string; bytes: number }> = [];
  stubRoutes({ seen });

  const result = await run<{ workspacePath: string; filename: string; sizeBytes: number; mimeType: string }>(
    driveDownloadTool,
    { driveObjectId: OBJECT_ID },
    contextWith({ user_id: "u-1", user_email: "alice@example.com", session_id: "thread-9" }, writes),
  );

  const resolveCall = seen.find((c) => c.url.includes("/api/runtime/drive/download"));
  assert.ok(resolveCall?.body);
  assert.equal(resolveCall.body.objectId, OBJECT_ID);
  assert.equal(resolveCall.body.actingUserId, "u-1");

  // Default destination: the same per-thread workspace directory the agent is
  // told to work in, named by the file's Drive filename.
  assert.equal(result.workspacePath, "users/alice_example.com/workspace/thread-9/report.csv");
  assert.deepEqual(writes, [{ path: result.workspacePath, bytes: result.sizeBytes }]);
  assert.equal(result.filename, "report.csv");
  assert.equal(result.mimeType, "text/csv");
});

test("drive_download honors an explicit destination path", async () => {
  const writes: Array<{ path: string; bytes: number }> = [];
  stubRoutes({});
  const result = await run<{ workspacePath: string }>(
    driveDownloadTool,
    { driveObjectId: OBJECT_ID, workspacePath: "users/alice@example.com/workspace/thread-9/in/data.csv" },
    contextWith({ user_id: "u-1", user_email: "alice@example.com", session_id: "thread-9" }, writes),
  );
  assert.equal(result.workspacePath, "users/alice@example.com/workspace/thread-9/in/data.csv");
});

test("drive_download surfaces an unreadable object as an actionable error", async () => {
  stubRoutes({ resolveStatus: 404 });
  await assert.rejects(
    run(
      driveDownloadTool,
      { driveObjectId: OBJECT_ID },
      contextWith({ user_id: "u-1", user_email: "alice@example.com" }, []),
    ),
    /no readable Drive file/,
  );
});

test("drive_download refuses without an acting user", async () => {
  stubRoutes({});
  await assert.rejects(
    run(driveDownloadTool, { driveObjectId: OBJECT_ID }, contextWith({}, [])),
    /calling user/,
  );
});

test("drive_download refuses a file over the workspace-copy cap before fetching bytes", async () => {
  const seen: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  stubRoutes({
    seen,
    object: {
      id: OBJECT_ID,
      filename: "huge.zip",
      mime_type: "application/zip",
      size_bytes: MAX_DRIVE_DOWNLOAD_BYTES + 1,
    },
  });
  await assert.rejects(
    run(
      driveDownloadTool,
      { driveObjectId: OBJECT_ID },
      contextWith({ user_id: "u-1", user_email: "alice@example.com" }, []),
    ),
    /workspace-copy cap/,
  );
  // The presigned GET must never have been fetched.
  assert.ok(!seen.some((c) => c.url.startsWith("https://r2.test/")));
});

test("defaultDestination falls back sanely without a thread or identity", () => {
  const reader = (entries: Record<string, unknown>) => {
    const map = new Map(Object.entries(entries));
    return { get: (key: string) => map.get(key) };
  };
  assert.equal(
    defaultDestination(reader({ user_email: "alice@example.com" }), "a.txt"),
    "users/alice_example.com/workspace/a.txt",
  );
  assert.equal(defaultDestination(undefined, "a.txt"), "downloads/a.txt");
});
