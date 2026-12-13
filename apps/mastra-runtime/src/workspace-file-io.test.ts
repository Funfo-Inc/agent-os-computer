import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { setAgentProjectRoots } from "./tools/common.js";
import { pdfCacheName, readWorkspaceFile, renderWorkspaceFileAsPdf } from "./workspace-file-io.js";
import { LINKS_OUTSIDE } from "./workspace-path-guard.js";

const root = mkdtempSync(join(tmpdir(), "agent-os-file-io-"));
after(() => rmSync(root, { recursive: true, force: true }));
const agent = join(root, "agents", "sales");
mkdirSync(join(agent, "users", "u1", "workspace"), { recursive: true });
mkdirSync(join(agent, "users", "u2", "workspace"), { recursive: true });
mkdirSync(join(root, "agents", "other"), { recursive: true });

writeFileSync(join(agent, "notes.md"), "# Hello\nこんにちは\n");
// "テスト" in Shift_JIS (CP932): what zengin bank-transfer files look like.
writeFileSync(join(agent, "zengin.txt"), Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x0a]));
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
writeFileSync(join(agent, "chart.png"), png);
writeFileSync(join(agent, "big.txt"), "x".repeat(300 * 1024));
writeFileSync(join(root, "agents", "other", "secret.txt"), "not yours");
writeFileSync(join(agent, "users", "u2", "workspace", "theirs.txt"), "u2 only");
symlinkSync(join(agent, "users", "u2", "workspace", "theirs.txt"), join(agent, "users", "u1", "workspace", "link.txt"));
writeFileSync(join(agent, "users", "u1", "workspace", "mine.txt"), "u1 file");

test("a text preview carries its content and charset", async () => {
  const md = await readWorkspaceFile(root, "sales", { path: "notes.md" });
  assert.equal(md.path, "notes.md");
  assert.equal(md.binary, false);
  assert.equal(md.truncated, false);
  assert.equal(md.content, "# Hello\nこんにちは\n");
  assert.equal(md.contentType, "text/plain; charset=utf-8");

  const sjis = await readWorkspaceFile(root, "sales", { path: "/zengin.txt" });
  assert.equal(sjis.content, "テスト\n");
  assert.equal(sjis.contentType, "text/plain; charset=shift_jis");
});

test("binary files report binary; whole-file reads carry exact bytes", async () => {
  const preview = await readWorkspaceFile(root, "sales", { path: "chart.png" });
  assert.equal(preview.binary, true);
  assert.equal(preview.content, null);
  assert.equal(preview.base64, undefined);

  const whole = await readWorkspaceFile(root, "sales", { path: "chart.png", includeBase64: true, maxBytes: 1024 });
  assert.deepEqual(Buffer.from(whole.base64 ?? "", "base64"), png);
  assert.equal(whole.truncated, false);
});

test("previews stop at 256 KiB; byte modes refuse files past maxBytes before reading", async () => {
  const preview = await readWorkspaceFile(root, "sales", { path: "big.txt" });
  assert.equal(preview.truncated, true);
  assert.equal(preview.content?.length, 256 * 1024);

  const tooBig = await readWorkspaceFile(root, "sales", { path: "big.txt", includeBase64: true, maxBytes: 1024 });
  assert.equal(tooBig.error, "file too large for preview");
  assert.equal(tooBig.size, 300 * 1024);
  assert.equal(tooBig.base64, undefined);
});

test("paths never leave the agent's root", async () => {
  assert.equal((await readWorkspaceFile(root, "sales", { path: "../other/secret.txt" })).error, "path escapes agent workspace");
  assert.equal((await readWorkspaceFile(root, "../agents/other", { path: "secret.txt" })).error, "path escapes agent workspace");
  assert.equal((await readWorkspaceFile(root, "sales", { path: "missing.txt" })).error, "file not found");
  assert.equal((await readWorkspaceFile(root, "sales", { path: "users" })).error, "path is a directory");
});

test("a confined read follows symlinks and refuses one pointing out of the person's area", async () => {
  const mine = await readWorkspaceFile(root, "sales", { path: "users/u1/workspace/mine.txt", confinedTo: "users/u1" });
  assert.equal(mine.content, "u1 file");
  const escaped = await readWorkspaceFile(root, "sales", { path: "users/u1/workspace/link.txt", confinedTo: "users/u1" });
  assert.equal(escaped.error, "path escapes own file area");
});

async function uploadServer(status = 200) {
  const received: Array<{ method?: string; type?: string; length?: string; chunked?: string; body: Buffer }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        method: req.method,
        type: req.headers["content-type"],
        length: req.headers["content-length"],
        chunked: req.headers["transfer-encoding"],
        body: Buffer.concat(chunks),
      });
      res.statusCode = status;
      res.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/put`;
  return { url, received, close: () => new Promise<void>((done) => server.close(() => done())) };
}

test("a relay read PUTs the file and returns the receipt the control plane checks", async () => {
  const server = await uploadServer();
  try {
    const receipt = await readWorkspaceFile(root, "sales", {
      path: "chart.png",
      maxBytes: 1024,
      uploadTo: { url: server.url, contentType: "image/png" },
    });
    assert.equal(receipt.uploaded, true);
    assert.equal(receipt.size, png.length);
    assert.equal(receipt.md5, createHash("md5").update(png).digest("hex"));
    assert.equal(server.received[0]?.method, "PUT");
    assert.equal(server.received[0]?.type, "image/png");
    assert.deepEqual(server.received[0]?.body, png);
    // One request with Content-Length, not chunked: R2's etag is the file's
    // MD5 only then, and the control plane's conditional copy relies on it.
    assert.equal(server.received[0]?.length, String(png.length));
    assert.equal(server.received[0]?.chunked, undefined);
  } finally {
    await server.close();
  }

  const failing = await uploadServer(403);
  try {
    const receipt = await readWorkspaceFile(root, "sales", {
      path: "notes.md",
      uploadTo: { url: failing.url, contentType: "text/markdown" },
    });
    assert.match(receipt.error ?? "", /^relay upload failed: HTTP 403/);
  } finally {
    await failing.close();
  }
});

test("a PDF render converts once, then serves the cache", async () => {
  writeFileSync(join(agent, "deck.pptx"), "fake deck");
  const cacheDir = mkdtempSync(join(tmpdir(), "agent-os-pdf-cache-"));
  let conversions = 0;
  const convert = async (args: string[]) => {
    conversions += 1;
    const outdir = args[args.indexOf("--outdir") + 1]!;
    writeFileSync(join(outdir, "deck.pdf"), "%PDF-1.7 fake");
    return { error: null, stdout: "", stderr: "" };
  };
  try {
    const first = await renderWorkspaceFileAsPdf(root, "sales", { path: "deck.pptx" }, { cacheDir, convert });
    assert.equal(first.cached, false);
    assert.equal(Buffer.from(first.base64 ?? "", "base64").toString(), "%PDF-1.7 fake");
    assert.equal(first.sourceSize, "fake deck".length);

    const second = await renderWorkspaceFileAsPdf(root, "sales", { path: "deck.pptx" }, { cacheDir, convert });
    assert.equal(second.cached, true);
    assert.equal(conversions, 1);
    assert.equal(readFileSync(join(cacheDir, (await import("node:fs")).readdirSync(cacheDir)[0]!), "utf8"), "%PDF-1.7 fake");
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("a PDF render reports a timeout or a failed conversion instead of throwing", async () => {
  writeFileSync(join(agent, "broken.docx"), "not a document");
  const cacheDir = mkdtempSync(join(tmpdir(), "agent-os-pdf-cache-"));
  try {
    const timedOut = await renderWorkspaceFileAsPdf(root, "sales", { path: "broken.docx" }, {
      cacheDir,
      convert: async () => ({ error: Object.assign(new Error("killed"), { killed: true }), stdout: "", stderr: "" }),
    });
    assert.equal(timedOut.error, "conversion timed out");
    const failed = await renderWorkspaceFileAsPdf(root, "sales", { path: "broken.docx" }, {
      cacheDir,
      convert: async () => ({ error: new Error("exit 1"), stdout: "", stderr: "Error: source file could not be loaded\n" }),
    });
    assert.equal(failed.error, "Error: source file could not be loaded");
    assert.equal((await renderWorkspaceFileAsPdf(root, "sales", { path: "nope.pptx" }, { cacheDir })).error, "file not found");
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Links. These reads run in the server, outside the sandbox an agent's
// commands run in, so a link the agent made (one `ln -s`) must not carry a
// read anywhere the sandbox hides: the data store, another agent, another
// person's folder.
// ---------------------------------------------------------------------------

mkdirSync(join(root, "data"), { recursive: true });
writeFileSync(join(root, "data", "mastra.db"), "every member's conversations");
mkdirSync(join(agent, "reference"), { recursive: true });
symlinkSync(join(root, "data", "mastra.db"), join(agent, "users", "u1", "workspace", "db.txt"));
symlinkSync(join(root, "agents", "other", "secret.txt"), join(agent, "reference", "other-agent.txt"));
symlinkSync(join(root, "data"), join(agent, "reference", "datadir"));
symlinkSync(join(agent, "users", "u2", "workspace", "theirs.txt"), join(agent, "reference", "shared-to-personal.txt"));
symlinkSync(join(agent, "users", "u1", "workspace", "mine.txt"), join(agent, "users", "u1", "workspace", "own-link.txt"));
symlinkSync(join(agent, "notes.md"), join(agent, "reference", "notes-link.md"));
symlinkSync(join(agent, "missing-target"), join(agent, "dangling.txt"));
symlinkSync(join(agent, "loop-b"), join(agent, "loop-a"));
symlinkSync(join(agent, "loop-a"), join(agent, "loop-b"));

test("a link out of the agent's folder is never read, in any mode", async () => {
  for (const path of ["users/u1/workspace/db.txt", "reference/other-agent.txt", "reference/datadir/mastra.db"]) {
    assert.equal((await readWorkspaceFile(root, "sales", { path })).error, LINKS_OUTSIDE, path);
    assert.equal((await readWorkspaceFile(root, "sales", { path, includeBase64: true })).error, LINKS_OUTSIDE, path);
    assert.equal((await renderWorkspaceFileAsPdf(root, "sales", { path })).error, LINKS_OUTSIDE, path);
  }
  const server = await uploadServer();
  try {
    const receipt = await readWorkspaceFile(root, "sales", {
      path: "users/u1/workspace/db.txt",
      uploadTo: { url: server.url, contentType: "application/octet-stream" },
    });
    assert.equal(receipt.error, LINKS_OUTSIDE);
    assert.equal(server.received.length, 0, "nothing was uploaded");
  } finally {
    await server.close();
  }
});

test("a personal folder stays personal through a link, with or without a confined read", async () => {
  // users/u1 -> users/u2: the control plane let u1 ask for a path under
  // users/u1, and the link must not turn that into u2's file.
  assert.equal((await readWorkspaceFile(root, "sales", { path: "users/u1/workspace/link.txt" })).error, LINKS_OUTSIDE);
  // A shared tree, which every member may read, must not lead into one either.
  assert.equal((await readWorkspaceFile(root, "sales", { path: "reference/shared-to-personal.txt" })).error, LINKS_OUTSIDE);
});

test("links that stay where the caller may already read still work", async () => {
  assert.equal((await readWorkspaceFile(root, "sales", { path: "users/u1/workspace/own-link.txt" })).content, "u1 file");
  assert.equal((await readWorkspaceFile(root, "sales", { path: "reference/notes-link.md" })).content, "# Hello\nこんにちは\n");
});

test("a Project the runtime linked in is readable through projects/, and only through it", async () => {
  const bundle = join(root, "projects", "p1");
  mkdirSync(bundle, { recursive: true });
  writeFileSync(join(bundle, "page.md"), "# Project page");
  mkdirSync(join(agent, "projects"), { recursive: true });
  symlinkSync(bundle, join(agent, "projects", "p1"));
  symlinkSync(join(bundle, "page.md"), join(agent, "reference", "project-page.md"));

  // Not a member (nothing registered for this agent): the link is dead.
  assert.equal((await readWorkspaceFile(root, "sales", { path: "projects/p1/page.md" })).error, LINKS_OUTSIDE);
  setAgentProjectRoots(agent, [bundle]);
  try {
    assert.equal((await readWorkspaceFile(root, "sales", { path: "projects/p1/page.md" })).content, "# Project page");
    // A link somewhere else in the folder does not get to borrow the grant.
    assert.equal((await readWorkspaceFile(root, "sales", { path: "reference/project-page.md" })).error, LINKS_OUTSIDE);
  } finally {
    setAgentProjectRoots(agent, []);
  }
});

test("dangling links, link loops, directories and pipes are refused without hanging", async () => {
  assert.equal((await readWorkspaceFile(root, "sales", { path: "dangling.txt" })).error, "file not found");
  assert.equal((await readWorkspaceFile(root, "sales", { path: "loop-a" })).error, LINKS_OUTSIDE);
  assert.equal((await readWorkspaceFile(root, "sales", { path: "reference/datadir" })).error, "path is a directory");
  // A FIFO would block a plain open() forever; the server must answer instead.
  execFileSync("mkfifo", [join(agent, "pipe")]);
  const started = Date.now();
  assert.equal((await readWorkspaceFile(root, "sales", { path: "pipe" })).error, "file cannot be read");
  assert.ok(Date.now() - started < 2_000);
});

test("a link planted at a render's cache name is not read out, and is replaced", async () => {
  writeFileSync(join(agent, "plan.docx"), "fake plan");
  const cacheDir = mkdtempSync(join(tmpdir(), "agent-os-pdf-cache-"));
  try {
    const source = join(agent, "plan.docx");
    const info = lstatSync(source, { bigint: true });
    const { name } = pdfCacheName(source, info.mtimeNs, Number(info.size));
    // What a command could leave in a shared cache dir: "the cached PDF" is the data store.
    symlinkSync(join(root, "data", "mastra.db"), join(cacheDir, name));
    const convert = async (args: string[]) => {
      writeFileSync(join(args[args.indexOf("--outdir") + 1]!, "plan.pdf"), "%PDF-1.7 real");
      return { error: null, stdout: "", stderr: "" };
    };
    const rendered = await renderWorkspaceFileAsPdf(root, "sales", { path: "plan.docx" }, { cacheDir, convert });
    assert.equal(rendered.cached, false, "the planted entry is not a cache hit");
    assert.equal(Buffer.from(rendered.base64 ?? "", "base64").toString(), "%PDF-1.7 real");
    assert.equal(lstatSync(join(cacheDir, name)).isSymbolicLink(), false, "the link was replaced by the render");
    assert.equal(readFileSync(join(root, "data", "mastra.db"), "utf8"), "every member's conversations", "and nothing was written through it");
    assert.deepEqual(readdirSync(cacheDir), [name]);
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("LibreOffice converts a private copy, never the path in the agent's folder", async () => {
  writeFileSync(join(agent, "sheet.xlsx"), "fake sheet");
  const cacheDir = mkdtempSync(join(tmpdir(), "agent-os-pdf-cache-"));
  let converted = "";
  try {
    const rendered = await renderWorkspaceFileAsPdf(root, "sales", { path: "sheet.xlsx" }, {
      cacheDir,
      convert: async (args: string[]) => {
        converted = args[args.length - 1]!;
        assert.equal(readFileSync(converted, "utf8"), "fake sheet");
        writeFileSync(join(args[args.indexOf("--outdir") + 1]!, "sheet.pdf"), "%PDF-1.7 sheet");
        return { error: null, stdout: "", stderr: "" };
      },
    });
    assert.equal(rendered.cached, false);
    assert.ok(converted.endsWith("/sheet.xlsx"));
    assert.ok(!converted.startsWith(agent), "the source handed to LibreOffice is outside the agent's folder");
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
