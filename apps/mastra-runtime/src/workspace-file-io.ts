import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createWriteStream, rmSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { chmod, mkdir, mkdtemp, open, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { pipeline } from "node:stream/promises";

import { openWorkspaceFile } from "./workspace-path-guard.js";

export { agentWorkspaceRoot } from "./workspace-path-guard.js";

/**
 * Reading an agent's workspace files for the control plane: previews, whole
 * files, a relay straight to R2, and LibreOffice renders to PDF. Served at
 * `POST /admin/agents/:agentId/workspace/file/read` and `/render-pdf`
 * (routes/workspace.ts).
 *
 * These used to run only as node scripts over the provider's exec
 * (src/lib/api/workspace-file-read.ts and workspace-file-render-pdf.ts in the
 * control plane), so opening a file depended on the host's exec being up. This
 * is the same logic in the server itself, answering with the exact JSON those
 * scripts printed, so the control plane can use either. Two differences, both
 * deliberate: uploads run asynchronously (a server must not block its event
 * loop for a 110-second curl the way a one-shot script could), and LibreOffice
 * gets a minimal environment instead of the server's.
 *
 * Callers do access control (the control plane's `resolveWorkspaceAccess` +
 * `canReadFilePath`). This keeps a read inside the agent's own files, links
 * followed: a file is opened first, judged by where the OPEN file really is
 * (workspace-path-guard.ts), and from then on only ever reached through its
 * open handle. An agent's command can make any link it likes in its folder,
 * and this code runs outside the sandbox that command runs in.
 */

export type WorkspaceFileResult = {
  path?: string;
  size?: number;
  modifiedAt?: string;
  truncated?: boolean;
  binary?: boolean;
  content?: string | null;
  contentType?: string;
  base64?: string;
  md5?: string;
  uploaded?: boolean;
  error?: string;
};

export type WorkspacePdfResult = {
  path?: string;
  base64?: string;
  cached?: boolean;
  ms?: number;
  size?: number;
  md5?: string;
  uploaded?: boolean;
  sourceSize?: number;
  modifiedAt?: string;
  error?: string;
};

export type UploadTarget = { url: string; contentType: string };

const PREVIEW_MAX_BYTES = 256 * 1024;
const FILE_UPLOAD_TIMEOUT_SECONDS = 110;
const PDF_UPLOAD_TIMEOUT_SECONDS = 60;
const PDF_MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const PDF_CONVERT_TIMEOUT_SECONDS = 100;
// Cache + LibreOffice profile live on the ephemeral container FS, never on the
// volume. The cache NAME is a contract with the docx/pptx skills' to_pdf.py
// (see `pdfCacheName`); the dir is shared with them.
const PDF_CACHE_DIR = "/tmp/funfo-preview-pdf";
const PDF_LO_PROFILE = "/tmp/agent-os-preview-lo-profile";
const PDF_CACHE_MAX_BYTES = 200 * 1024 * 1024;

function relPath(agentRoot: string, target: string): string {
  return relative(agentRoot, target).split(sep).join("/");
}

export function looksBinary(buf: Uint8Array): boolean {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i += 1) {
    const byte = buf[i] ?? 0;
    if (byte === 0) return true;
    if (byte < 0x09) return true;
    if (byte > 0x0d && byte < 0x20) return true;
  }
  return false;
}

/**
 * Decode text bytes with whichever of UTF-8 and Shift_JIS yields fewer U+FFFD
 * replacements: most files are UTF-8, but zengin (全銀) bank-transfer files are
 * CP932 with half-width katakana.
 */
export function decodeText(buf: Uint8Array): { text: string; charset: "utf-8" | "shift_jis" } {
  const countBad = (s: string) => {
    let n = 0;
    for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) === 0xfffd) n += 1;
    return n;
  };
  const utf8 = new TextDecoder("utf-8").decode(buf);
  const utf8Bad = countBad(utf8);
  if (utf8Bad === 0) return { text: utf8, charset: "utf-8" };
  let sjis: string | null = null;
  try {
    sjis = new TextDecoder("shift_jis").decode(buf);
  } catch {
    sjis = null;
  }
  if (sjis !== null && countBad(sjis) < utf8Bad) return { text: sjis, charset: "shift_jis" };
  return { text: utf8, charset: "utf-8" };
}

/** Hash an open file from its first byte, without moving its read position. */
function md5OfHandle(handle: FileHandle): Promise<string> {
  return new Promise((done, fail) => {
    const hash = createHash("md5");
    handle
      .createReadStream({ start: 0, autoClose: false })
      .on("error", fail)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => done(hash.digest("hex")));
  });
}

/** The first `length` bytes of an open file. */
async function readHandle(handle: FileHandle, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(buf, done, length - done, done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done === length ? buf : buf.subarray(0, done);
}

const CURL_ENV_KEYS = [
  "PATH",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "ALL_PROXY",
  "https_proxy", "http_proxy", "no_proxy", "all_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE",
];

function curlEnv(): Record<string, string> {
  const env: Record<string, string> = { PATH: "/usr/local/bin:/usr/bin:/bin" };
  for (const key of CURL_ENV_KEYS) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

/**
 * PUT an OPEN file to a presigned URL as a single request with Content-Length,
 * so R2's etag is the file's MD5 (the control plane's conditional copy relies
 * on that). curl, as the exec scripts did; run asynchronously.
 *
 * curl gets the file as its standard input and is told to upload
 * `/dev/stdin`: it reads the very file this server opened and checked, never a
 * path it would have to resolve again, and because that is a regular file it
 * still knows the size and sends Content-Length.
 */
export function putHandle(
  handle: FileHandle,
  target: UploadTarget,
  timeoutSeconds: number,
): Promise<{ ok: true } | { ok: false; why: string }> {
  return new Promise((done) => {
    const child = spawn(
      "curl",
      [
        "-sS", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", String(timeoutSeconds),
        "-X", "PUT", "-H", `Content-Type: ${target.contentType}`, "-T", "/dev/stdin", target.url,
      ],
      {
        stdio: [handle.fd, "pipe", "pipe"],
        // Not the server's environment (it holds the gateway secret and keys):
        // only what curl needs to find itself and to reach the network.
        env: curlEnv(),
      },
    );
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: { ok: true } | { ok: false; why: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, why: "upload timed out" });
    }, (timeoutSeconds + 10) * 1000);
    child.stdout?.on("data", (chunk) => { stdout = (stdout + String(chunk)).slice(-4096); });
    child.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-4096); });
    child.on("error", (error) => finish({ ok: false, why: error.message }));
    child.on("close", (exitCode) => {
      const code = stdout.trim();
      if (exitCode === 0 && code === "200") return finish({ ok: true });
      finish({ ok: false, why: code ? `HTTP ${code} ${stderr.trim().slice(0, 200)}` : `curl exited ${exitCode} ${stderr.trim().slice(0, 200)}` });
    });
  });
}

export async function readWorkspaceFile(
  root: string,
  agentSlug: string,
  input: {
    path: string;
    includeBase64?: boolean;
    maxBytes?: number;
    uploadTo?: UploadTarget;
    /** Public sharing: the file must really be in this subtree of the agent's folder. */
    confinedTo?: string;
  },
): Promise<WorkspaceFileResult> {
  const opened = await openWorkspaceFile(root, agentSlug, input.path, { confinedTo: input.confinedTo });
  if (!opened.ok) return { error: opened.error };
  const { handle, target, agentRoot, info } = opened.file;
  try {
    const includeBase64 = input.includeBase64 === true;
    const maxBytes = input.maxBytes && input.maxBytes > 0 ? input.maxBytes : 0;
    const size = Number(info.size);
    const path = relPath(agentRoot, target);
    const modifiedAt = info.mtime.toISOString();
    // Byte modes stop BEFORE reading a file past the ceiling.
    if ((includeBase64 || input.uploadTo) && maxBytes > 0 && size > maxBytes) {
      return { error: "file too large for preview", size, modifiedAt, path };
    }
    if (input.uploadTo) {
      const md5 = await md5OfHandle(handle);
      const put = await putHandle(handle, input.uploadTo, FILE_UPLOAD_TIMEOUT_SECONDS);
      if (!put.ok) return { error: `relay upload failed: ${put.why}` };
      return { path, size, modifiedAt, md5, uploaded: true };
    }
    const truncated = size > PREVIEW_MAX_BYTES;
    // A preview needs only its first 256 KiB; the whole file only as base64.
    const buf = await readHandle(handle, includeBase64 ? size : Math.min(size, PREVIEW_MAX_BYTES));
    const slice = truncated ? buf.subarray(0, PREVIEW_MAX_BYTES) : buf;
    const binary = looksBinary(slice);
    const decoded = includeBase64 || binary ? null : decodeText(slice);
    return {
      path,
      size,
      modifiedAt,
      truncated: includeBase64 ? false : truncated,
      binary,
      content: decoded ? decoded.text : null,
      contentType: binary ? "application/octet-stream" : `text/plain; charset=${decoded ? decoded.charset : "utf-8"}`,
      base64: includeBase64 ? buf.toString("base64") : undefined,
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * The render cache's file name. CONTRACT with the docx/pptx skills'
 * scripts/to_pdf.py, which publish their verification renders here:
 * `sha256(absolute source path)[:32]-<mtime in whole ms from ns>-<size>.pdf`.
 */
export function pdfCacheName(target: string, mtimeNs: bigint, size: number): { name: string; prefix: string } {
  const prefix = `${createHash("sha256").update(target, "utf8").digest("hex").slice(0, 32)}-`;
  return { prefix, name: `${prefix}${(mtimeNs / 1000000n).toString()}-${size}.pdf` };
}

type ConvertResult = { error: (Error & { killed?: boolean }) | null; stdout: string; stderr: string };

export type PdfDeps = {
  cacheDir?: string;
  /** Runs LibreOffice. Swappable in tests. */
  convert?: (args: string[], timeoutMs: number) => Promise<ConvertResult>;
};

function runSoffice(args: string[], timeoutMs: number): Promise<ConvertResult> {
  return new Promise((done) => {
    execFile(
      "soffice",
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        // Not the server's environment (it holds the gateway secret and keys).
        env: {
          PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
          LANG: process.env.LANG ?? "C.UTF-8",
          HOME: "/tmp",
          SAL_USE_VCLPLUGIN: "svp",
        },
      },
      (error, stdout, stderr) => done({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }),
    );
  });
}

async function prunePdfCache(cacheDir: string, keepName: string, prefix: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(cacheDir);
  } catch {
    return;
  }
  const entries: Array<{ full: string; name: string; size: number; mtime: number }> = [];
  for (const name of names) {
    const full = join(cacheDir, name);
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) continue;
    if (name !== keepName && name.startsWith(prefix)) {
      await rm(full, { force: true }).catch(() => undefined);
      continue;
    }
    entries.push({ full, name, size: st.size, mtime: st.mtimeMs });
  }
  let total = entries.reduce((sum, e) => sum + e.size, 0);
  if (total <= PDF_CACHE_MAX_BYTES) return;
  entries.sort((a, b) => a.mtime - b.mtime);
  for (const entry of entries) {
    if (total <= PDF_CACHE_MAX_BYTES) break;
    if (entry.name === keepName) continue;
    await rm(entry.full, { force: true }).catch(() => undefined);
    total -= entry.size;
  }
}

/**
 * Open a file this server made (a cached render, LibreOffice's output) by its
 * name, refusing a link AT that name. The cache directory is world-writable on
 * a computer whose commands are not sandboxed, where a command could plant
 * `<cache name>.pdf -> some/secret` for the server to read out.
 */
async function openOwnFile(path: string): Promise<{ handle: FileHandle; size: number } | null> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  const info = await handle.stat().catch(() => null);
  if (!info?.isFile() || info.size === 0) {
    await handle.close().catch(() => undefined);
    return null;
  }
  return { handle, size: info.size };
}

async function publishPdf(
  pdf: { handle: FileHandle; size: number },
  extra: WorkspacePdfResult,
  uploadTo: UploadTarget | undefined,
): Promise<WorkspacePdfResult> {
  if (!uploadTo) return { ...extra, base64: (await readHandle(pdf.handle, pdf.size)).toString("base64") };
  const md5 = await md5OfHandle(pdf.handle);
  const put = await putHandle(pdf.handle, uploadTo, PDF_UPLOAD_TIMEOUT_SECONDS);
  if (!put.ok) return { error: `relay upload failed: ${put.why}` };
  return { ...extra, md5, size: pdf.size, uploaded: true };
}

export async function renderWorkspaceFileAsPdf(
  root: string,
  agentSlug: string,
  input: { path: string; uploadTo?: UploadTarget },
  deps: PdfDeps = {},
): Promise<WorkspacePdfResult> {
  const cacheDir = deps.cacheDir ?? PDF_CACHE_DIR;
  const convert = deps.convert ?? runSoffice;
  const opened = await openWorkspaceFile(root, agentSlug, input.path);
  if (!opened.ok) return { error: opened.error };
  const { handle, target, agentRoot, info } = opened.file;
  let scratch: string | null = null;
  try {
    const sourceSize = Number(info.size);
    if (sourceSize > PDF_MAX_SOURCE_BYTES) {
      return { error: "file too large to convert for preview", size: sourceSize };
    }
    const path = relPath(agentRoot, target);
    const { name, prefix } = pdfCacheName(target, info.mtimeNs, sourceSize);
    const cached = join(cacheDir, name);
    const base = { path, sourceSize, modifiedAt: info.mtime.toISOString() };
    const hit = await openOwnFile(cached);
    if (hit) {
      try {
        return await publishPdf(hit, { ...base, cached: true }, input.uploadTo);
      } finally {
        await hit.handle.close().catch(() => undefined);
      }
    }

    // Sticky and world-writable: the skills' to_pdf.py (another uid) publishes here too.
    await mkdir(cacheDir, { recursive: true, mode: 0o1777 }).catch(() => undefined);
    await chmod(cacheDir, 0o1777).catch(() => undefined);
    // LibreOffice takes a path, and a path can be re-pointed after it was
    // checked. So it converts a private copy of the file that was opened and
    // checked, in a directory only this server can enter. Separate in/out
    // dirs: soffice names its output after the input file.
    scratch = await mkdtemp(join("/tmp", "agent-os-pdf-"));
    const inDir = join(scratch, "in");
    const outDir = join(scratch, "out");
    await mkdir(inDir, { mode: 0o700 });
    await mkdir(outDir, { mode: 0o700 });
    const source = join(inDir, basename(target));
    await pipeline(
      handle.createReadStream({ start: 0, autoClose: false }),
      createWriteStream(source, { mode: 0o600, flags: "wx" }),
    );
    const started = Date.now();
    const res = await convert(
      [
        `-env:UserInstallation=file://${PDF_LO_PROFILE}`,
        "--headless",
        "--norestore",
        "--convert-to",
        "pdf",
        "--outdir",
        outDir,
        source,
      ],
      PDF_CONVERT_TIMEOUT_SECONDS * 1000,
    );
    const produced = await openOwnFile(join(outDir, `${basename(target).replace(/\.[^.]+$/, "")}.pdf`));
    if (!produced) {
      const why = res.error?.killed
        ? "conversion timed out"
        : (res.stderr || res.stdout || "").trim().split("\n").pop() || "conversion produced no output";
      return { error: why };
    }
    try {
      const ms = Date.now() - started;
      // Publish to the cache atomically, best effort: this render is served
      // from LibreOffice's own output either way.
      await publishToCache(cached, await readHandle(produced.handle, produced.size));
      const result = await publishPdf(produced, { ...base, cached: false, ms }, input.uploadTo);
      await prunePdfCache(cacheDir, name, prefix);
      return result;
    } finally {
      await produced.handle.close().catch(() => undefined);
    }
  } finally {
    await handle.close().catch(() => undefined);
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

/** Write a render into the shared cache under its final name, never through a link. */
async function publishToCache(cached: string, bytes: Buffer): Promise<void> {
  const tmpOut = `${cached}.${process.pid}.${Date.now()}.part`;
  try {
    // Exclusive + no-follow: a link someone left at the temp name is an error, not a destination.
    const out = await open(
      tmpOut,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o644,
    );
    try {
      await out.writeFile(bytes);
    } finally {
      await out.close();
    }
    // rename replaces whatever is at the cache name, a link included, with the file itself.
    await rename(tmpOut, cached);
  } catch {
    await rm(tmpOut, { force: true }).catch(() => undefined);
  }
}
