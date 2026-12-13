import "server-only";

import { runtimeExec } from "@/lib/runtime/client";
import { agentRootShell } from "@/lib/runtime/computer-root";

import { postWorkspaceFileRequest } from "./workspace-file-http";

import { isPdfRenderable } from "./workspace-file-formats";

/**
 * Render an office document from the agent workspace to PDF, on the runtime,
 * so the browser can preview formats no JS renderer handles well.
 *
 * Why server-side: `.pptx` has no in-browser renderer of the quality
 * `docx-preview` / SheetJS give us for Word and sheets — slide masters, layout
 * inheritance, theme colours and charts are where the JS libraries fall down.
 * The runtime image already bakes LibreOffice Writer/Impress/Calc (image
 * 0.11.0, for the Office specialist), so converting there gives us PowerPoint
 * fidelity from the same engine the agent itself verifies its decks with — and
 * the browser renders the resulting PDF natively, with no JS payload at all.
 *
 * The same path covers every format LibreOffice opens but the browser doesn't:
 * `.pptx`/`.ppt`/`.odp`, and the legacy `.doc`/`.odt`/`.rtf` that had no
 * preview before.
 *
 * Conversions are cached on the runtime under /tmp, keyed by the source's
 * mtime + size, so reopening a file is a plain read. /tmp (not the volume) is
 * deliberate: the cache is worth ~2s to rebuild and must never grow the
 * tenant's persistent storage.
 */
export type WorkspacePdfRenderResponse = {
  path?: string;
  /** The rendered PDF, base64. Absent when `error` is set or `uploadTo` was used. */
  base64?: string;
  /** True when the conversion was served from the runtime-side cache. */
  cached?: boolean;
  /** Wall-clock milliseconds LibreOffice took (absent on a cache hit). */
  ms?: number;
  /** `uploadTo` receipt: the rendered PDF's byte size and hex MD5. */
  size?: number;
  md5?: string;
  uploaded?: boolean;
  /** `uploadTo` receipt: the SOURCE document's size and mtime. */
  sourceSize?: number;
  modifiedAt?: string;
  error?: string;
};

/**
 * Source-size ceiling for conversion. Well under the route's 100 MB byte cap:
 * a deck this large takes LibreOffice long enough that the user is better
 * served by the download button than by a spinner.
 */
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

/** Ceiling for one LibreOffice run. The cloud host caps an exec session at ~2 min. */
const CONVERT_TIMEOUT_SECONDS = 100;

export async function renderAgentWorkspaceFileAsPdf(
  tenantId: string,
  agentSlug: string,
  filePath: string,
  options: {
    /**
     * Hand the PDF to R2 from the box (curl to this presigned PUT) instead of
     * base64 on stdout; the response then carries `size`/`md5`/`uploaded`.
     * See workspace-file-relay.ts.
     */
    uploadTo?: { url: string; contentType: string };
  } = {},
): Promise<WorkspacePdfRenderResponse> {
  if (!isPdfRenderable(filePath)) {
    return { error: "file type is not convertible to PDF" };
  }
  // The agent computer's own render endpoint (image 0.209.0+) first: it
  // doesn't need the provider's exec. Only an image that predates it falls
  // through to the script; a computer that has the endpoint and fails throws
  // here instead (see postWorkspaceFileRequest: the script runs as root and
  // follows links the endpoint refuses).
  const viaHttp = await postWorkspaceFileRequest<WorkspacePdfRenderResponse>(tenantId, agentSlug, "render-pdf", {
    path: filePath,
    uploadTo: options.uploadTo,
  });
  if (viaHttp) return viaHttp;
  const filePathB64 = Buffer.from(filePath, "utf8").toString("base64");
  const uploadUrlB64 = options.uploadTo
    ? Buffer.from(options.uploadTo.url, "utf8").toString("base64")
    : "";
  const uploadContentType = options.uploadTo?.contentType ?? "";
  const { stdout } = await runtimeExec(
    tenantId,
    String.raw`set -euo pipefail
AGENT_ROOT=${agentRootShell(agentSlug)}
FILE_PATH_B64=${JSON.stringify(filePathB64)}
MAX_SOURCE_BYTES=${JSON.stringify(String(MAX_SOURCE_BYTES))}
CONVERT_TIMEOUT=${JSON.stringify(String(CONVERT_TIMEOUT_SECONDS))}
UPLOAD_URL_B64=${JSON.stringify(uploadUrlB64)}
UPLOAD_CONTENT_TYPE=${JSON.stringify(uploadContentType)}
export AGENT_ROOT FILE_PATH_B64 MAX_SOURCE_BYTES CONVERT_TIMEOUT UPLOAD_URL_B64 UPLOAD_CONTENT_TYPE
node <<'NODE'
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawnSync } = require('node:child_process');

const root = process.env.AGENT_ROOT;
const requested = Buffer.from(process.env.FILE_PATH_B64 || '', 'base64')
  .toString('utf8')
  .replace(/^[/\\]+/, '');
const target = path.resolve(root, requested);
const maxSourceBytes = Number(process.env.MAX_SOURCE_BYTES || '0');
const convertTimeout = Number(process.env.CONVERT_TIMEOUT || '100');
const uploadUrl = process.env.UPLOAD_URL_B64
  ? Buffer.from(process.env.UPLOAD_URL_B64, 'base64').toString('utf8')
  : '';
const uploadContentType = process.env.UPLOAD_CONTENT_TYPE || 'application/pdf';

// Cache + LibreOffice profile both live on the ephemeral container FS, never
// on the per-tenant volume: neither is worth persisting and the volume must
// not grow with preview traffic.
const CACHE_DIR = '/tmp/funfo-preview-pdf';
// A dedicated UserInstallation keeps this LibreOffice out of the profile an
// agent's own soffice run uses. Sharing one profile makes concurrent
// instances contend (the second refuses to start or silently serializes),
// which would let an agent's export stall a user's preview and vice versa.
const LO_PROFILE = '/tmp/agent-os-preview-lo-profile';
// Total cache ceiling; oldest entries are dropped past it.
const CACHE_MAX_BYTES = 200 * 1024 * 1024;

function out(payload) {
  console.log('WORKSPACE_PDF_JSON:' + JSON.stringify(payload));
}

function md5File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    fsSync.createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

// Hand the PDF back: base64 on stdout, or — when the control plane staged a
// presigned PUT — straight from this box to R2 with only a receipt on stdout
// (single PUT with Content-Length, so R2's etag is the MD5 reported here).
async function publish(file, extra) {
  if (!uploadUrl) {
    const bytes = await fs.readFile(file);
    out({ ...extra, base64: bytes.toString('base64') });
    return;
  }
  const md5 = await md5File(file);
  const st = await fs.stat(file);
  const put = spawnSync(
    'curl',
    [
      '-sS', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '60',
      '-X', 'PUT', '-H', 'Content-Type: ' + uploadContentType, '-T', file, uploadUrl,
    ],
    { encoding: 'utf8', maxBuffer: 1024 * 1024 },
  );
  const code = (put.stdout || '').trim();
  if (put.error || put.status !== 0 || code !== '200') {
    const why = put.error
      ? put.error.message
      : 'HTTP ' + code + ' ' + (put.stderr || '').trim().slice(0, 200);
    out({ error: 'relay upload failed: ' + why });
    return;
  }
  out({ ...extra, md5, size: st.size, uploaded: true });
}

function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, SAL_USE_VCLPLUGIN: 'svp', HOME: '/tmp' },
      },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }),
    );
  });
}

// Drop stale renders of the SAME source (the mtime/size suffix changed), then
// trim the whole cache to CACHE_MAX_BYTES oldest-first.
async function prune(keepName, prefix) {
  let names = [];
  try {
    names = await fs.readdir(CACHE_DIR);
  } catch {
    return;
  }
  const entries = [];
  for (const name of names) {
    const full = path.join(CACHE_DIR, name);
    let st;
    try {
      st = await fs.stat(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    if (name !== keepName && name.startsWith(prefix)) {
      await fs.rm(full, { force: true }).catch(() => {});
      continue;
    }
    entries.push({ full, name, size: st.size, mtime: st.mtimeMs });
  }
  let total = entries.reduce((sum, e) => sum + e.size, 0);
  if (total <= CACHE_MAX_BYTES) return;
  entries.sort((a, b) => a.mtime - b.mtime);
  for (const entry of entries) {
    if (total <= CACHE_MAX_BYTES) break;
    if (entry.name === keepName) continue;
    await fs.rm(entry.full, { force: true }).catch(() => {});
    total -= entry.size;
  }
}

(async () => {
  if (!(target === root || target.startsWith(root + path.sep))) {
    out({ error: 'path escapes agent workspace' });
    return;
  }
  let info;
  try {
    info = await fs.stat(target);
  } catch (error) {
    out({ error: error && error.code === 'ENOENT' ? 'file not found' : String(error && error.message || error) });
    return;
  }
  if (info.isDirectory()) {
    out({ error: 'path is a directory' });
    return;
  }
  if (maxSourceBytes > 0 && info.size > maxSourceBytes) {
    out({ error: 'file too large to convert for preview', size: info.size });
    return;
  }

  const rel = path.relative(root, target).split(path.sep).join('/');
  // Cache key. Keyed on the source's identity AND version, so an edited file
  // never serves its predecessor's render.
  //
  // CONTRACT — this exact name is also produced by the docx/pptx skills'
  // scripts/to_pdf.py, which publish their verification render into this cache.
  // The skills already render every document they author (that is how the agent
  // checks its own work), so the first preview of an agent-authored file costs
  // no conversion at all. Both sides must derive the name identically:
  //
  //   sha256(absolute source path as utf-8)[:32] - <mtime in whole ms> - <size> .pdf
  //
  // mtime is derived from NANOSECONDS by integer division on both sides. Float
  // milliseconds would let JS and Python rounding disagree by 1ms and miss.
  // A mismatch only ever costs a re-conversion — it can never serve the wrong
  // file, because the key still pins path + mtime + size.
  const exact = await fs.stat(target, { bigint: true });
  const prefix = crypto.createHash('sha256').update(target, 'utf8').digest('hex').slice(0, 32) + '-';
  const name = prefix + (exact.mtimeNs / 1000000n).toString() + '-' + info.size + '.pdf';
  const cached = path.join(CACHE_DIR, name);

  try {
    const hit = await fs.stat(cached);
    if (hit.isFile() && hit.size > 0) {
      await publish(cached, { path: rel, cached: true, sourceSize: info.size, modifiedAt: info.mtime.toISOString() });
      return;
    }
  } catch {
    // cache miss — convert below
  }

  // 1777 (sticky, world-writable) because BOTH writers must be able to publish
  // here: this exec runs as root, while the skills' to_pdf.py runs as the agent
  // (uid mastra, or a per-agent uid under uid isolation). Sticky + 0644 files
  // means a second writer can add entries but cannot modify or unlink another's.
  await fs.mkdir(CACHE_DIR, { recursive: true, mode: 0o1777 }).catch(() => {});
  await fs.chmod(CACHE_DIR, 0o1777).catch(() => {});
  // Convert into a private scratch dir: soffice names its output after the
  // INPUT file, so two conversions sharing an outdir would collide on
  // same-named sources from different folders.
  const scratch = await fs.mkdtemp(path.join('/tmp', 'agent-os-pdf-'));
  const started = Date.now();
  try {
    const res = await run(
      'soffice',
      [
        '-env:UserInstallation=file://' + LO_PROFILE,
        '--headless',
        '--norestore',
        '--convert-to',
        'pdf',
        '--outdir',
        scratch,
        target,
      ],
      convertTimeout * 1000,
    );
    const produced = path.join(scratch, path.basename(target).replace(/\.[^.]+$/, '') + '.pdf');
    let bytes = null;
    try {
      bytes = await fs.readFile(produced);
    } catch {
      bytes = null;
    }
    if (!bytes || bytes.length === 0) {
      const why = res.error && res.error.killed
        ? 'conversion timed out'
        : ((res.stderr || res.stdout || '').trim().split('\n').pop() || 'conversion produced no output');
      out({ error: why });
      return;
    }
    const ms = Date.now() - started;
    // Publish atomically so a concurrent reader never sees a partial file.
    const tmpOut = cached + '.' + process.pid + '.part';
    await fs.writeFile(tmpOut, bytes);
    // If the rename into the cache fails we still serve from the scratch copy;
    // publish before prune, which would otherwise sweep that copy away.
    const published = await fs.rename(tmpOut, cached).then(() => cached).catch(() => tmpOut);
    await publish(published, { path: rel, cached: false, ms, sourceSize: info.size, modifiedAt: info.mtime.toISOString() });
    await prune(name, prefix);
    if (published === tmpOut) await fs.rm(tmpOut, { force: true }).catch(() => {});
  } finally {
    fsSync.rmSync(scratch, { recursive: true, force: true });
  }
})().catch((error) => {
  out({ error: (error && error.message) || String(error) });
});
NODE`,
    { timeoutSeconds: CONVERT_TIMEOUT_SECONDS + 20 },
  );
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((part) => part.startsWith("WORKSPACE_PDF_JSON:"));
  if (!line) {
    throw new Error(`agent computer pdf render returned no JSON marker: ${stdout.slice(0, 500)}`);
  }
  return JSON.parse(
    line.slice("WORKSPACE_PDF_JSON:".length),
  ) as WorkspacePdfRenderResponse;
}
