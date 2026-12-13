import "server-only";

import { runtimeExec } from "@/lib/runtime/client";
import { agentRootShell } from "@/lib/runtime/computer-root";

import { postWorkspaceFileRequest, readViaPreviewEndpoint } from "./workspace-file-http";

/**
 * Shared read primitive for the agent-level workspace file APIs
 * (`GET /api/workspace/file` preview/download and
 * `POST /api/workspace/file/attach`). Reads one file out of
 * `/home/mastra/agents/<slug>/`, trying in turn:
 *   1. the agent computer's own read endpoint (image 0.209.0+), which answers
 *      with the same JSON and doesn't need the provider's exec;
 *   2. the exec script below, ONLY for an image that predates that endpoint.
 *      A computer that has the endpoint and fails to answer never gets the
 *      script: it runs as root outside the command sandbox and follows links;
 *   3. when either fails, the plain preview endpoint every image has, which
 *      can still open UTF-8 text up to 256 KiB (workspace-file-http.ts).
 *
 * Callers are responsible for access control (`resolveWorkspaceAccess` +
 * `canReadFilePath`) — this helper only enforces path containment inside the
 * agent root.
 *
 * Three shapes, picked by `options`:
 *   - default: metadata + a ≤256 KiB text preview (`content`), or `binary`.
 *   - `includeBase64`: the whole file as base64 on stdout. Exec stdout moves
 *     ~200 KB/s and truncates past a few MB, so this is the legacy/fallback
 *     transfer only.
 *   - `uploadTo`: the box `curl -T`s the file to a presigned PUT URL itself
 *     and stdout carries just a receipt (`size`, `modifiedAt`, `md5`,
 *     `uploaded: true`). See workspace-file-relay.ts.
 */
export type WorkspaceFileResponse = {
  path?: string;
  size?: number;
  modifiedAt?: string;
  truncated?: boolean;
  binary?: boolean;
  content?: string | null;
  contentType?: string;
  base64?: string;
  /** `uploadTo` receipt: hex MD5 of the bytes the box uploaded. */
  md5?: string;
  uploaded?: boolean;
  error?: string;
};

export type ReadAgentWorkspaceFileOptions = {
  includeBase64?: boolean;
  maxBytes?: number;
  uploadTo?: { url: string; contentType: string };
  /** Public sharing is stricter than preview: resolved files must stay in
   * this user subtree, including after following any filesystem symlinks. */
  confinedTo?: string;
};

export async function readAgentWorkspaceFile(
  tenantId: string,
  agentSlug: string,
  filePath: string,
  options: ReadAgentWorkspaceFileOptions = {},
): Promise<WorkspaceFileResponse> {
  let viaHttp: WorkspaceFileResponse | null;
  try {
    viaHttp = await postWorkspaceFileRequest<WorkspaceFileResponse>(tenantId, agentSlug, "read", {
      path: filePath,
      includeBase64: options.includeBase64 === true,
      maxBytes: options.maxBytes,
      uploadTo: options.uploadTo,
      confinedTo: options.confinedTo,
    });
  } catch (error) {
    // The computer has the read endpoint and could not answer. The preview
    // endpoint is the same guarded reader, so it may still serve small text;
    // the exec script below is not an option (see postWorkspaceFileRequest).
    const preview = await readViaPreviewEndpoint(tenantId, agentSlug, filePath, options);
    if (preview) return preview;
    throw error;
  }
  if (viaHttp) return viaHttp;
  // Only for an image older than the endpoint (0.209.0).
  try {
    return await readAgentWorkspaceFileViaExec(tenantId, agentSlug, filePath, options);
  } catch (error) {
    const preview = await readViaPreviewEndpoint(tenantId, agentSlug, filePath, options);
    if (preview) return preview;
    throw error;
  }
}

async function readAgentWorkspaceFileViaExec(
  tenantId: string,
  agentSlug: string,
  filePath: string,
  options: ReadAgentWorkspaceFileOptions,
): Promise<WorkspaceFileResponse> {
  const filePathB64 = Buffer.from(filePath, "utf8").toString("base64");
  const includeBase64 = options.includeBase64 === true ? "1" : "";
  const inlineMaxBytes = options.maxBytes ? String(options.maxBytes) : "";
  // Base64 so the shell never interprets anything in a presigned URL.
  const uploadUrlB64 = options.uploadTo
    ? Buffer.from(options.uploadTo.url, "utf8").toString("base64")
    : "";
  const uploadContentType = options.uploadTo?.contentType ?? "";
  const { stdout } = await runtimeExec(
    tenantId,
    String.raw`set -euo pipefail
AGENT_ROOT=${agentRootShell(agentSlug)}
FILE_PATH_B64=${JSON.stringify(filePathB64)}
INCLUDE_BASE64=${JSON.stringify(includeBase64)}
INLINE_MAX_BYTES=${JSON.stringify(inlineMaxBytes)}
UPLOAD_URL_B64=${JSON.stringify(uploadUrlB64)}
UPLOAD_CONTENT_TYPE=${JSON.stringify(uploadContentType)}
CONFINED_TO_B64=${JSON.stringify(Buffer.from(options.confinedTo ?? "", "utf8").toString("base64"))}
export AGENT_ROOT FILE_PATH_B64 INCLUDE_BASE64 INLINE_MAX_BYTES UPLOAD_URL_B64 UPLOAD_CONTENT_TYPE CONFINED_TO_B64
node <<'NODE'
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = process.env.AGENT_ROOT;
const requested = Buffer.from(process.env.FILE_PATH_B64 || '', 'base64')
  .toString('utf8')
  .replace(/^[/\\]+/, '');
let target = path.resolve(root, requested);
const previewMaxBytes = 256 * 1024;
const inlineMaxBytes = process.env.INLINE_MAX_BYTES
  ? Number(process.env.INLINE_MAX_BYTES)
  : 0;
const includeBase64 = process.env.INCLUDE_BASE64 === '1';
const uploadUrl = process.env.UPLOAD_URL_B64
  ? Buffer.from(process.env.UPLOAD_URL_B64, 'base64').toString('utf8')
  : '';
const uploadContentType = process.env.UPLOAD_CONTENT_TYPE || 'application/octet-stream';

function rel(p) {
  return path.relative(root, p).split(path.sep).join('/');
}

function looksBinary(buf) {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i += 1) {
    const byte = buf[i] ?? 0;
    if (byte === 0) return true;
    if (byte < 0x09) return true;
    if (byte > 0x0d && byte < 0x20) return true;
  }
  return false;
}

// Decode a text file's bytes, picking the encoding that yields the fewest
// U+FFFD replacement characters. Most workspace files are UTF-8, but the
// zengin (全銀) bank-transfer outputs are CP932 (Shift_JIS) with half-width
// katakana — decoding those as UTF-8 produces mojibake. We compare both:
//   - clean UTF-8 (0 bad chars) wins immediately.
//   - a CP932 file decoded as UTF-8 is full of replacement chars, while its
//     Shift_JIS decode is clean → Shift_JIS wins.
//   - a UTF-8 file truncated mid-character has at most ~1 bad char, far
//     fewer than the garbage a Shift_JIS misread would produce → UTF-8 wins.
function decodeText(buf) {
  const countBad = (s) => {
    let n = 0;
    for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) === 0xfffd) n += 1;
    return n;
  };
  const utf8 = new TextDecoder('utf-8').decode(buf);
  const utf8Bad = countBad(utf8);
  if (utf8Bad === 0) return { text: utf8, charset: 'utf-8' };
  let sjis = null;
  try {
    sjis = new TextDecoder('shift_jis').decode(buf);
  } catch {
    sjis = null;
  }
  if (sjis !== null && countBad(sjis) < utf8Bad) {
    return { text: sjis, charset: 'shift_jis' };
  }
  return { text: utf8, charset: 'utf-8' };
}

(async () => {
  if (!(target === root || target.startsWith(root + path.sep))) {
    console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({ error: 'path escapes agent workspace' }));
    return;
  }
  let info;
  try {
    if (process.env.CONFINED_TO_B64) {
      const confinedTo = Buffer.from(process.env.CONFINED_TO_B64, 'base64').toString('utf8');
      const realRoot = await fs.realpath(root);
      const allowedRoot = path.resolve(realRoot, confinedTo);
      target = await fs.realpath(target);
      if (!allowedRoot.startsWith(realRoot + path.sep) || !target.startsWith(allowedRoot + path.sep)) {
        console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({ error: 'path escapes own file area' }));
        return;
      }
    }
    info = await fs.stat(target);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({ error: 'file not found' }));
      return;
    }
    throw error;
  }
  if (info.isDirectory()) {
    console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({ error: 'path is a directory' }));
    return;
  }
  // Byte-mode (inline/download) ceiling: bail BEFORE reading so we never
  // base64-encode multi-gigabyte files through stdout. Caller distinguishes
  // this from generic errors via the literal string.
  if ((includeBase64 || uploadUrl) && inlineMaxBytes > 0 && info.size > inlineMaxBytes) {
    console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({
      error: 'file too large for preview',
      size: info.size,
      modifiedAt: info.mtime.toISOString(),
      path: rel(target),
    }));
    return;
  }
  // Relay mode: hash, then let curl stream the file straight to R2 (a single
  // PUT with Content-Length, so R2's etag is this MD5 — the control plane's
  // conditional copy depends on that). Nothing but the receipt hits stdout.
  if (uploadUrl) {
    const md5 = await new Promise((resolve, reject) => {
      const hash = crypto.createHash('md5');
      fsSync.createReadStream(target)
        .on('error', reject)
        .on('data', (chunk) => hash.update(chunk))
        .on('end', () => resolve(hash.digest('hex')));
    });
    const put = spawnSync(
      'curl',
      [
        '-sS', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '110',
        '-X', 'PUT', '-H', 'Content-Type: ' + uploadContentType, '-T', target, uploadUrl,
      ],
      { encoding: 'utf8', maxBuffer: 1024 * 1024 },
    );
    const code = (put.stdout || '').trim();
    if (put.error || put.status !== 0 || code !== '200') {
      const why = put.error
        ? put.error.message
        : 'HTTP ' + code + ' ' + (put.stderr || '').trim().slice(0, 200);
      console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({ error: 'relay upload failed: ' + why }));
      return;
    }
    console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({
      path: rel(target),
      size: info.size,
      modifiedAt: info.mtime.toISOString(),
      md5,
      uploaded: true,
    }));
    return;
  }
  const buf = await fs.readFile(target);
  const truncated = info.size > previewMaxBytes;
  const slice = truncated ? buf.subarray(0, previewMaxBytes) : buf;
  const binary = looksBinary(slice);
  const decoded = includeBase64 || binary ? null : decodeText(slice);
  console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({
    path: rel(target),
    size: info.size,
    modifiedAt: info.mtime.toISOString(),
    truncated: includeBase64 ? false : truncated,
    binary,
    content: decoded ? decoded.text : null,
    contentType: binary
      ? 'application/octet-stream'
      : 'text/plain; charset=' + (decoded ? decoded.charset : 'utf-8'),
    base64: includeBase64 ? buf.toString('base64') : undefined,
  }));
})().catch((error) => {
  console.log('WORKSPACE_FILE_JSON:' + JSON.stringify({ error: error.message || String(error) }));
});
NODE`,
  );
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((part) => part.startsWith("WORKSPACE_FILE_JSON:"));
  if (!line) throw new Error(`workspace file returned no JSON marker: ${stdout.slice(0, 500)}`);
  return JSON.parse(line.slice("WORKSPACE_FILE_JSON:".length)) as WorkspaceFileResponse;
}

/**
 * Map a workspace file's extension to a HTTP `Content-Type`. Used by both
 * the inline and download byte modes so:
 *   - PDF / image / media / docx / xlsx inline previews render natively in
 *     the browser (or hand off to the right SheetJS / docx-preview
 *     renderer) instead of arriving as `application/octet-stream` and
 *     forcing a save. PDFs in particular need `application/pdf` so the
 *     browser's built-in viewer (which we embed via `<iframe>`) takes
 *     over instead of triggering a download.
 *   - Downloads carry the right MIME so the OS opens them in the matching
 *     app on double-click.
 *
 * Anything not in the map falls back to `application/octet-stream`, which
 * the browser handles by offering a save dialog — safe default for unknown
 * binaries.
 */
export function mimeForExtension(filePath: string): string {
  const ext = (filePath.split(".").pop() ?? "").toLowerCase();
  const map: Record<string, string> = {
    // PDF
    pdf: "application/pdf",
    // Images
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    ico: "image/x-icon",
    avif: "image/avif",
    heic: "image/heic",
    // Audio
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    flac: "audio/flac",
    aac: "audio/aac",
    // Video
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mkv: "video/x-matroska",
    // Office
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    rtf: "application/rtf",
    // Text / code
    txt: "text/plain; charset=utf-8",
    log: "text/plain; charset=utf-8",
    md: "text/markdown; charset=utf-8",
    markdown: "text/markdown; charset=utf-8",
    csv: "text/csv; charset=utf-8",
    tsv: "text/tab-separated-values; charset=utf-8",
    json: "application/json; charset=utf-8",
    yaml: "text/yaml; charset=utf-8",
    yml: "text/yaml; charset=utf-8",
    xml: "application/xml; charset=utf-8",
    html: "text/html; charset=utf-8",
    htm: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    mjs: "text/javascript; charset=utf-8",
    cjs: "text/javascript; charset=utf-8",
    jsx: "text/javascript; charset=utf-8",
    ts: "text/typescript; charset=utf-8",
    tsx: "text/typescript; charset=utf-8",
    py: "text/x-python; charset=utf-8",
    rb: "text/x-ruby; charset=utf-8",
    go: "text/x-go; charset=utf-8",
    rs: "text/x-rust; charset=utf-8",
    java: "text/x-java; charset=utf-8",
    kt: "text/x-kotlin; charset=utf-8",
    swift: "text/x-swift; charset=utf-8",
    c: "text/x-c; charset=utf-8",
    h: "text/x-c; charset=utf-8",
    cpp: "text/x-c++; charset=utf-8",
    hpp: "text/x-c++; charset=utf-8",
    sh: "application/x-sh; charset=utf-8",
    bash: "application/x-sh; charset=utf-8",
    sql: "application/sql; charset=utf-8",
    toml: "application/toml; charset=utf-8",
    ini: "text/plain; charset=utf-8",
    env: "text/plain; charset=utf-8",
    // Archives
    zip: "application/zip",
    tar: "application/x-tar",
    gz: "application/gzip",
    "7z": "application/x-7z-compressed",
  };
  return map[ext] ?? "application/octet-stream";
}
