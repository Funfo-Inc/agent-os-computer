import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Fetched = { path: string; init?: RequestInit & { passive?: boolean } };

type Result = {
  path?: string;
  size?: number;
  content?: string | null;
  contentType?: string;
  base64?: string;
  md5?: string;
  uploaded?: boolean;
  error?: string;
};

type Http = {
  postWorkspaceFileRequest: (tenant: string, slug: string, action: string, body: Record<string, unknown>) => Promise<Result | null>;
  readViaPreviewEndpoint: (tenant: string, slug: string, path: string, options: Record<string, unknown>) => Promise<Result | null>;
};

// Load workspace-file-http.ts with a stand-in agent computer: `respond` plays
// the runtime's HTTP answer, and global fetch plays R2's presigned PUT.
function load(respond: (path: string, init?: RequestInit) => Response, putStatus = 200) {
  const fetched: Fetched[] = [];
  const puts: Array<{ url: string; type: string | null; body: Buffer }> = [];
  const modules: Record<string, unknown> = {
    "server-only": {},
    "node:crypto": { createHash },
    "@/lib/runtime/client": {
      tenantRuntimeFetch: async (_tenant: string, path: string, init?: RequestInit) => {
        fetched.push({ path, init });
        return { response: respond(path, init) };
      },
    },
  };
  const exports: Partial<Http> = {};
  const compiled = ts.transpileModule(readFileSync("src/lib/api/workspace-file-http.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(compiled.outputText, {
    exports,
    Buffer,
    AbortSignal,
    require(id: string) {
      assert.ok(id in modules, `Unexpected dependency: ${id}`);
      return modules[id];
    },
    fetch: async (url: string, init: RequestInit) => {
      puts.push({
        url,
        type: new Headers(init.headers).get("Content-Type"),
        body: Buffer.from(init.body as Uint8Array),
      });
      return new Response(null, { status: putStatus });
    },
  });
  return { http: exports as Http, fetched, puts };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("the full reader is asked first, and an image without it answers null so exec takes over", async () => {
  const supported = load(() => json({ path: "a.png", base64: "AAEC" }));
  const read = await supported.http.postWorkspaceFileRequest("t", "sales", "read", { path: "a.png", includeBase64: true });
  assert.deepEqual(read, { path: "a.png", base64: "AAEC" });
  assert.equal(supported.fetched[0]?.path, "/admin/agents/sales/workspace/file/read");
  assert.equal(supported.fetched[0]?.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(supported.fetched[0]?.init?.body)), { path: "a.png", includeBase64: true });

  // Older images: Hono's plain-text 404 for a route that doesn't exist.
  const older = load(() => new Response("404 Not Found", { status: 404 }));
  assert.equal(await older.http.postWorkspaceFileRequest("t", "sales", "render-pdf", { path: "d.pptx" }), null);
  // A computer that HAS the endpoint and fails is not "older": the caller must
  // not reach for the exec script, which follows links the endpoint refuses.
  for (const failing of [
    load(() => new Response("upstream timed out", { status: 504 })),
    load(() => new Response("oops", { status: 500 })),
    load(() => new Response("not json", { status: 200 })),
    load(() => {
      throw new Error("socket hang up");
    }),
  ]) {
    await assert.rejects(
      failing.http.postWorkspaceFileRequest("t", "sales", "read", { path: "a.png" }),
      /agent computer/,
    );
  }
  // Busy, restarting or unreachable is the computer's state, not a bug here:
  // its own error type, which the file route answers with a 502. A 4xx or an
  // unreadable answer means the two sides disagree, so it stays a plain Error.
  const kinds: string[] = [];
  for (const respond of [
    () => new Response("no healthy upstream", { status: 503 }),
    () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); },
    () => new Response("unauthorized", { status: 401 }),
    () => new Response("not json", { status: 200 }),
  ]) {
    await load(respond).http.postWorkspaceFileRequest("t", "sales", "read", { path: "a.png" })
      .catch((error: Error) => kinds.push(error.name));
  }
  assert.deepEqual(kinds, ["AgentComputerFileError", "AgentComputerFileError", "Error", "Error"]);
  // Domain errors still come back as 200 + error, like the exec scripts.
  const missing = load(() => json({ error: "file not found" }));
  assert.deepEqual(await missing.http.postWorkspaceFileRequest("t", "sales", "read", { path: "x" }), { error: "file not found" });
});

const md = "# Notes\nこんにちは\n";
const mdPreview = { path: "notes.md", size: Buffer.byteLength(md), modifiedAt: "2026-11-01T00:00:00.000Z", truncated: false, binary: false, content: md };

test("the preview fallback opens text: a preview, the whole file, or a relay with a matching receipt", async () => {
  const { http, fetched, puts } = load(() => json(mdPreview));
  const preview = await http.readViaPreviewEndpoint("t", "sales", "notes.md", {});
  assert.equal(preview?.content, md);
  assert.equal(preview?.contentType, "text/plain; charset=utf-8");
  assert.equal(fetched[0]?.path, "/admin/agents/sales/workspace/file?path=notes.md");
  assert.equal(fetched[0]?.init?.passive, false, "opening a file wakes a sleeping computer");

  const whole = await http.readViaPreviewEndpoint("t", "sales", "notes.md", { includeBase64: true, maxBytes: 1024 });
  assert.equal(Buffer.from(whole?.base64 ?? "", "base64").toString("utf8"), md);

  const relayed = await http.readViaPreviewEndpoint("t", "sales", "notes.md", {
    uploadTo: { url: "https://r2.example/put", contentType: "text/markdown" },
  });
  assert.equal(relayed?.uploaded, true);
  assert.equal(relayed?.size, Buffer.byteLength(md));
  assert.equal(relayed?.md5, createHash("md5").update(md, "utf8").digest("hex"));
  assert.equal(puts[0]?.type, "text/markdown");
  assert.equal(puts[0]?.body.toString("utf8"), md);
});

test("the preview fallback refuses what it can't serve exactly", async () => {
  const binary = load(() => json({ ...mdPreview, path: "a.png", binary: true, content: null }));
  assert.equal(await binary.http.readViaPreviewEndpoint("t", "sales", "a.png", { includeBase64: true }), null);
  const cut = load(() => json({ ...mdPreview, truncated: true }));
  assert.equal(await cut.http.readViaPreviewEndpoint("t", "sales", "notes.md", { includeBase64: true }), null);
  // Shift_JIS bytes decoded as UTF-8 wouldn't round-trip: never served as bytes.
  const mangled = load(() => json({ ...mdPreview, content: "��\n", size: 7 }));
  assert.equal(await mangled.http.readViaPreviewEndpoint("t", "sales", "z.txt", { includeBase64: true }), null);
  // Public sharing needs a symlink check this endpoint can't do: not even asked.
  const confined = load(() => json(mdPreview));
  assert.equal(await confined.http.readViaPreviewEndpoint("t", "sales", "notes.md", { confinedTo: "users/u1" }), null);
  assert.equal(confined.fetched.length, 0);
  // A sleeping computer that didn't wake, or an unreachable one: no answer.
  const asleep = load(() => new Response("{}", { status: 503, headers: { "X-Runtime-Asleep": "1" } }));
  assert.equal(await asleep.http.readViaPreviewEndpoint("t", "sales", "notes.md", {}), null);
});

test("the preview fallback reports a missing file and the size ceiling like the exec reader", async () => {
  const missing = load(() => json({ error: "file not found" }, 404));
  const gone = await missing.http.readViaPreviewEndpoint("t", "sales", "gone.md", {});
  assert.deepEqual(Object.keys(gone ?? {}), ["error"]);
  assert.equal(gone?.error, "file not found");
  const big = load(() => json({ ...mdPreview, size: 5000 }));
  const tooBig = await big.http.readViaPreviewEndpoint("t", "sales", "notes.md", { includeBase64: true, maxBytes: 1000 });
  assert.equal(tooBig?.error, "file too large for preview");
  const failedPut = load(() => json(mdPreview), 403);
  const receipt = await failedPut.http.readViaPreviewEndpoint("t", "sales", "notes.md", {
    uploadTo: { url: "https://r2.example/put", contentType: "text/markdown" },
  });
  assert.equal(receipt?.error, "relay upload failed: HTTP 403");
});
