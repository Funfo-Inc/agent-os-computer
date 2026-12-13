// Product photos for the catalog (product-catalog.ts), fetched by the agent
// computer itself and embedded as data URIs, so the page that is rendered
// needs no network at all.
//
// The addresses come from the model, which read them off a shop's page, so
// this is a fetch of a URL we did not choose. It is bounded on every side:
//   - HTTPS on the default port only, no credentials in the URL;
//   - the host must resolve to public addresses, and the connection is pinned
//     to the address that was checked (a second DNS answer can't swap it for
//     an internal one);
//   - redirects are followed by hand, each hop checked again;
//   - the body is capped while it streams, and must be a raster image by its
//     own first bytes, whatever the server calls it;
//   - no cookies and no agent identity are sent.
// A photo that fails any of this is simply missing: the catalog draws a
// placeholder and the comparison still goes out.

import { lookup } from "node:dns/promises";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runFfmpeg } from "./inline-image-fit.js";

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
/** All photos together: a slow shop CDN must not hold the reply. */
const TOTAL_BUDGET_MS = 20_000;
const CONCURRENCY = 4;
/** Long side of the embedded copy: 2× the largest size the catalog draws it at. */
const EMBED_MAX_DIMENSION = 640;
/** An original small enough to embed untouched when it can't be re-encoded. */
const EMBED_FALLBACK_MAX_BYTES = 300 * 1024;

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127], // unspecified and loopback
  ["64:ff9b::", 96], // NAT64: an IPv4 address in disguise
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** An address on the public internet: not loopback, private, link-local, metadata or reserved. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family !== 6) return false;
  // `::ffff:10.0.0.1` reaches the IPv4 host it wraps.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1]) return isPublicAddress(mapped[1]);
  if (/^::ffff:/i.test(address)) return false;
  return !blocked.check(address, "ipv6");
}

export type ResolvedHost = { address: string; family: 4 | 6 };
export type HostResolver = (hostname: string) => Promise<ResolvedHost[]>;

const resolveHost: HostResolver = async (hostname) => {
  const answers = await lookup(hostname, { all: true, verbatim: true });
  return answers.flatMap((answer) => (answer.family === 4 || answer.family === 6 ? [{ address: answer.address, family: answer.family }] : []));
};

/**
 * The address to connect to for `url`, or null when the URL isn't one we
 * fetch. EVERY answer has to be public: a host that resolves to one public and
 * one internal address is refused, not raced.
 */
export async function publicTargetFor(url: string, resolve: HostResolver = resolveHost): Promise<{ url: URL; target: ResolvedHost } | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(hostname);
  if (literal) {
    return isPublicAddress(hostname) ? { url: parsed, target: { address: hostname, family: literal === 4 ? 4 : 6 } } : null;
  }
  let answers: ResolvedHost[];
  try {
    answers = await resolve(hostname);
  } catch {
    return null;
  }
  const first = answers[0];
  if (!first || !answers.every((answer) => isPublicAddress(answer.address))) return null;
  return { url: parsed, target: first };
}

type RawResponse = { status: number; location: string | null; body: Buffer };

/** One GET, connected to the checked address; the body stops at the cap. */
function getPinned(url: URL, target: ResolvedHost, deadline: number): Promise<RawResponse | null> {
  return new Promise((resolve) => {
    const timeout = Math.max(1, Math.min(FETCH_TIMEOUT_MS, deadline - Date.now()));
    let settled = false;
    const finish = (value: RawResponse | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const req = request(
      url,
      {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", "Accept-Encoding": "identity" },
        // Pin the connection to the address that passed the check. Node asks
        // with `all: true` when it races address families.
        lookup: (_hostname, options, callback) => {
          const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all === true;
          if (all) (callback as (err: null, addresses: ResolvedHost[]) => void)(null, [target]);
          else (callback as (err: null, address: string, family: number) => void)(null, target.address, target.family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        if (status >= 300 && status < 400) {
          res.resume();
          finish({ status, location, body: Buffer.alloc(0) });
          return;
        }
        const declared = Number(res.headers["content-length"]);
        if (status !== 200 || (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES)) {
          res.destroy();
          finish(null);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > MAX_IMAGE_BYTES) {
            res.destroy();
            finish(null);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => finish({ status, location: null, body: Buffer.concat(chunks) }));
        res.on("error", () => finish(null));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(null);
    }, timeout);
    req.on("error", () => finish(null));
    req.end();
  });
}

export type CatalogImageKind = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "image/avif";

/** What the bytes are, by their own header. SVG and anything else is refused. */
export function sniffCatalogImage(bytes: Buffer): CatalogImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) return "image/png";
  if (bytes.length >= 6 && (bytes.toString("latin1", 0, 6) === "GIF87a" || bytes.toString("latin1", 0, 6) === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && bytes.toString("latin1", 4, 8) === "ftyp" && /^(avif|avis)$/.test(bytes.toString("latin1", 8, 12))) return "image/avif";
  return null;
}

export type FetchedImage = { bytes: Buffer; mimeType: CatalogImageKind };

/** The image at `url`, or null. Never throws. */
export async function fetchCatalogImage(
  url: string,
  options: { resolve?: HostResolver; deadline?: number } = {},
): Promise<FetchedImage | null> {
  const deadline = options.deadline ?? Date.now() + FETCH_TIMEOUT_MS;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (Date.now() >= deadline) return null;
    const checked = await publicTargetFor(current, options.resolve);
    if (!checked) return null;
    const response = await getPinned(checked.url, checked.target, deadline);
    if (!response) return null;
    if (response.status >= 300 && response.status < 400) {
      if (!response.location) return null;
      try {
        current = new URL(response.location, checked.url).href;
      } catch {
        return null;
      }
      continue;
    }
    const mimeType = sniffCatalogImage(response.body);
    return mimeType ? { bytes: response.body, mimeType } : null;
  }
  return null;
}

/** Re-encode to the size the catalog draws: JPEG stays JPEG, the rest become PNG so transparency survives. */
async function shrink(image: FetchedImage): Promise<FetchedImage | null> {
  const jpeg = image.mimeType === "image/jpeg";
  const dir = mkdtempSync(join(tmpdir(), "catalog-image-"));
  try {
    const inputPath = join(dir, "input");
    const outputPath = join(dir, jpeg ? "output.jpg" : "output.png");
    writeFileSync(inputPath, image.bytes);
    await runFfmpeg([
      "-y",
      "-loglevel",
      "error",
      "-i",
      inputPath,
      "-frames:v",
      "1",
      "-vf",
      `scale='min(${EMBED_MAX_DIMENSION},iw)':'min(${EMBED_MAX_DIMENSION},ih)':force_original_aspect_ratio=decrease`,
      ...(jpeg ? ["-q:v", "4"] : []),
      outputPath,
    ]);
    const bytes = readFileSync(outputPath);
    return bytes.byteLength > 0 ? { bytes, mimeType: jpeg ? "image/jpeg" : "image/png" } : null;
  } catch {
    // No ffmpeg, or an input it can't read: a small original is still fine as
    // it is (the browser that draws the catalog reads every type accepted here).
    return image.bytes.byteLength <= EMBED_FALLBACK_MAX_BYTES ? image : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export type CatalogImageLoader = (urls: readonly string[]) => Promise<Map<string, string>>;

/** Each address that loaded, as a data URI ready for the catalog page. */
export const loadCatalogImages: CatalogImageLoader = async (urls) => {
  const unique = [...new Set(urls)];
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const loaded = new Map<string, string>();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const url = unique[next];
      next += 1;
      if (!url) continue;
      const fetched = await fetchCatalogImage(url, { deadline }).catch(() => null);
      const fitted = fetched ? await shrink(fetched).catch(() => null) : null;
      if (fitted) loaded.set(url, `data:${fitted.mimeType};base64,${fitted.bytes.toString("base64")}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unique.length) }, worker));
  return loaded;
};
