import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createTool } from "@mastra/core/tools";

import {
  filenameFromContentDisposition,
  filenameFromUrl,
  makeBrowserDownloadTool,
  safeDownloadFilename,
  unclaimedPath,
  type ApiResponseLike,
  type BrowserManagerLike,
  type DownloadLike,
} from "./browser-download";

/**
 * Drives `browser_download` end-to-end against a fake BrowserManager and a
 * temp MASTRA_ROOT — the full execute path (identity resolution, directory
 * layout, naming, size cap) with no Chromium involved.
 */

const SLUG = "browser-bot";

function freshRoot(): string {
  process.env.TENANT_ID = "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
  process.env.MASTRA_ROOT = mkdtempSync(join(tmpdir(), "browser-download-"));
  return process.env.MASTRA_ROOT;
}

type ExecContext = Parameters<NonNullable<ReturnType<typeof createTool>["execute"]>>[1];

function contextWith(values: Record<string, unknown>): ExecContext {
  return { requestContext: { get: (key: string) => values[key] } } as unknown as ExecContext;
}

/** The context an interactive web chat carries. */
function chatContext(): ExecContext {
  return contextWith({ user_email: "wei@example.com", session_id: "thread-1" });
}

const OUTPUTS_REL = "users/wei_example.com/workspace/thread-1/outputs";

function fakeResponse(input: {
  ok?: boolean;
  status?: number;
  headers?: Record<string, string>;
  body?: Buffer;
}): ApiResponseLike {
  return {
    ok: () => input.ok ?? true,
    status: () => input.status ?? 200,
    headers: () => input.headers ?? {},
    body: async () => input.body ?? Buffer.from("bytes"),
  };
}

function fakeManager(input: {
  response?: ApiResponseLike;
  download?: DownloadLike | "timeout";
}): BrowserManagerLike {
  return {
    getPage: () => ({
      waitForEvent: () =>
        input.download === "timeout" || !input.download
          ? Promise.reject(new Error("Timeout 30000ms exceeded"))
          : Promise.resolve(input.download),
      request: {
        get: async () => {
          if (!input.response) throw new Error("unexpected request.get");
          return input.response;
        },
      },
    }),
    getLocator: () => ({ click: async () => undefined }),
  };
}

function downloadTool(manager: BrowserManagerLike, slug: string = SLUG) {
  return makeBrowserDownloadTool(async () => manager, slug);
}

test("url mode saves the fetched bytes under the thread's outputs folder", async () => {
  const root = freshRoot();
  const tool = downloadTool(
    fakeManager({
      response: fakeResponse({
        headers: { "content-disposition": 'attachment; filename="report.pdf"' },
        body: Buffer.from("PDFDATA"),
      }),
    }),
  );

  const result = (await tool.execute!(
    { url: "https://portal.example/invoices/latest" },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, true);
  assert.equal(result.path, `${OUTPUTS_REL}/report.pdf`);
  const saved = readFileSync(join(root, "agents", SLUG, OUTPUTS_REL, "report.pdf"), "utf8");
  assert.equal(saved, "PDFDATA");
  assert.match(String(result.hint), /preview card/);
});

test("url mode falls back to the URL's segment for a name and repeats get suffixes", async () => {
  const root = freshRoot();
  const tool = downloadTool(
    fakeManager({ response: fakeResponse({ body: Buffer.from("v1") }) }),
  );

  const first = (await tool.execute!(
    { url: "https://portal.example/files/%E8%AB%8B%E6%B1%82%E6%9B%B8.csv" },
    chatContext(),
  )) as Record<string, unknown>;
  const second = (await tool.execute!(
    { url: "https://portal.example/files/%E8%AB%8B%E6%B1%82%E6%9B%B8.csv" },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(first.path, `${OUTPUTS_REL}/請求書.csv`);
  assert.equal(second.path, `${OUTPUTS_REL}/請求書-2.csv`);
  assert.equal(readFileSync(join(root, "agents", SLUG, OUTPUTS_REL, "請求書-2.csv"), "utf8"), "v1");
});

test("url mode refuses a file the server declares over the cap", async () => {
  freshRoot();
  const tool = downloadTool(
    fakeManager({
      response: fakeResponse({ headers: { "content-length": String(151 * 1024 * 1024) } }),
    }),
  );

  const result = (await tool.execute!(
    { url: "https://portal.example/huge.zip" },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, false);
  assert.match(String(result.hint), /151 MB/);
});

test("url mode surfaces an HTTP error with a sign-in hint", async () => {
  freshRoot();
  const tool = downloadTool(
    fakeManager({ response: fakeResponse({ ok: false, status: 403 }) }),
  );

  const result = (await tool.execute!(
    { url: "https://portal.example/secret.pdf" },
    chatContext(),
  )) as Record<string, unknown>;

  assert.equal(result.success, false);
  assert.match(String(result.hint), /HTTP 403/);
  assert.match(String(result.hint), /signed-in/);
});

test("ref mode captures the download event and keeps the site's filename", async () => {
  const root = freshRoot();
  const download: DownloadLike = {
    suggestedFilename: () => "statement 2026-08.xlsx",
    saveAs: async (path: string) => writeFileSync(path, "XLSX"),
  };
  const tool = downloadTool(fakeManager({ download }));

  const result = (await tool.execute!({ ref: "@e7" }, chatContext())) as Record<string, unknown>;

  assert.equal(result.success, true);
  assert.equal(result.path, `${OUTPUTS_REL}/statement 2026-08.xlsx`);
  assert.equal(
    readFileSync(join(root, "agents", SLUG, OUTPUTS_REL, "statement 2026-08.xlsx"), "utf8"),
    "XLSX",
  );
});

test("ref mode explains itself when the click never starts a download", async () => {
  freshRoot();
  const tool = downloadTool(fakeManager({ download: "timeout" }));

  const result = (await tool.execute!({ ref: "@e7" }, chatContext())) as Record<string, unknown>;

  assert.equal(result.success, false);
  assert.match(String(result.hint), /`url`/);
});

test("refuses without exactly one of ref/url, and without a user identity", async () => {
  freshRoot();
  const tool = downloadTool(fakeManager({}));

  const neither = (await tool.execute!({}, chatContext())) as Record<string, unknown>;
  const both = (await tool.execute!(
    { ref: "@e1", url: "https://x.example/f" },
    chatContext(),
  )) as Record<string, unknown>;
  const anonymous = (await tool.execute!(
    { url: "https://x.example/f" },
    contextWith({}),
  )) as Record<string, unknown>;

  assert.equal(neither.success, false);
  assert.equal(both.success, false);
  assert.equal(anonymous.success, false);
  assert.match(String(anonymous.hint), /no user identity/i);
});

test("filename helpers: content-disposition, URL segments, hygiene, collisions", () => {
  assert.equal(
    filenameFromContentDisposition("attachment; filename*=UTF-8''%E8%AB%8B%E6%B1%82%E6%9B%B8.pdf"),
    "請求書.pdf",
  );
  assert.equal(filenameFromContentDisposition('inline; filename="a.csv"'), "a.csv");
  assert.equal(filenameFromContentDisposition(undefined), null);
  assert.equal(filenameFromUrl("https://x.example/a/b/c.pdf?sig=1"), "c.pdf");
  assert.equal(filenameFromUrl("https://x.example/"), null);
  // Path separators and traversal collapse into a plain segment.
  assert.equal(safeDownloadFilename("../../etc/passwd"), "_.._etc_passwd");
  assert.equal(safeDownloadFilename("  "), "download");
  assert.equal(safeDownloadFilename("請求書 8月.pdf"), "請求書 8月.pdf");

  const dir = mkdtempSync(join(tmpdir(), "unclaimed-"));
  writeFileSync(join(dir, "a.txt"), "x");
  writeFileSync(join(dir, "a-2.txt"), "x");
  assert.equal(unclaimedPath(dir, "a.txt"), "a-3.txt");
  assert.equal(unclaimedPath(dir, "b.txt"), "b.txt");
});
