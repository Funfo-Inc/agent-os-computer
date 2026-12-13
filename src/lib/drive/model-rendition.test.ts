import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, describe, it } from "node:test";

import sharp from "sharp";

// `model-rendition` imports the R2 client, a server-only module. Stub the
// guard the way the repo's other server-module tests do; nothing here touches
// R2 — every test injects its own store.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
  APP_URL: "https://agent-os.test",
  ATTACHMENT_PROXY_SECRET: "proxy-secret",
})) {
  process.env[key] ||= value;
}

type ModelRenditionModule = typeof import("./model-rendition");
type ModelRenditionStore = import("./model-rendition").ModelRenditionStore;
type ModelRenditionSource = import("./model-rendition").ModelRenditionSource;

// Loaded in `before`: the test files are compiled as CommonJS, where a
// top-level await is not available, and the stub above has to be in place
// before the module graph is evaluated.
let mod: ModelRenditionModule;
let KEYS: ReturnType<ModelRenditionModule["modelRenditionKeys"]>;
/** The fixtures are PNGs, so their renditions are PNGs. */
let RENDITION_KEY: string;
before(async () => {
  mod = await import("./model-rendition");
  KEYS = mod.modelRenditionKeys("tenant-1", "obj-1");
  RENDITION_KEY = KEYS.image("png");
});

// Tiny limits so the fixtures can stay tiny: a 300x200 image is 10 x 7 = 70
// patches, over a 50-patch ceiling; 100x100 is 16, under it.
const LIMITS = { maxPatches: 50, maxSidePx: 400 };
const MAX_DIMENSION = 128;
const ORIGINAL_KEY = "tenants/tenant-1/drive/obj-1";

async function png(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({
      create: { width, height, channels: 3, background: { r: 10, g: 200, b: 30 } },
    })
      .png()
      .toBuffer(),
  );
}

type Call = { op: "getRange" | "get" | "put"; key: string };

/** An in-memory R2 that records every call. */
function fakeStore(objects: Record<string, Uint8Array> = {}) {
  const map = new Map<string, { bytes: Uint8Array; contentType: string }>();
  for (const [key, bytes] of Object.entries(objects)) {
    map.set(key, { bytes, contentType: "application/octet-stream" });
  }
  const calls: Call[] = [];
  const store: ModelRenditionStore = {
    async getRange(key, start, end) {
      calls.push({ op: "getRange", key });
      const entry = map.get(key);
      return entry ? entry.bytes.subarray(start, end + 1) : null;
    },
    async get(key) {
      calls.push({ op: "get", key });
      return map.get(key)?.bytes ?? null;
    },
    async put(key, bytes, contentType) {
      calls.push({ op: "put", key });
      map.set(key, { bytes, contentType });
    },
  };
  return {
    store,
    calls,
    map,
    reset: () => {
      calls.length = 0;
    },
  };
}

function source(overrides: Partial<ModelRenditionSource> = {}): ModelRenditionSource {
  return {
    id: "obj-1",
    tenant_id: "tenant-1",
    r2_key: ORIGINAL_KEY,
    mime_type: "image/png",
    etag: "etag-1",
    size_bytes: 1234,
    ...overrides,
  };
}

function verdictOf(map: Map<string, { bytes: Uint8Array }>) {
  return mod.parseVerdict(map.get(KEYS.verdict)?.bytes ?? null);
}

const ORIGINAL = { key: ORIGINAL_KEY, rendered: false } as const;
function rendition() {
  return { key: RENDITION_KEY, rendered: true, contentType: "image/png" } as const;
}

describe("modelRenditionKeys / modelRenditionFilename", () => {
  it("keeps renditions next to the tenant's drive, out of the drive prefix itself", () => {
    assert.equal(KEYS.verdict, "tenants/tenant-1/drive-renditions/obj-1/model.json");
    assert.equal(KEYS.image("jpeg"), "tenants/tenant-1/drive-renditions/obj-1/model.jpg");
    assert.equal(KEYS.image("png"), "tenants/tenant-1/drive-renditions/obj-1/model.png");
    assert.equal(KEYS.image("webp"), "tenants/tenant-1/drive-renditions/obj-1/model.webp");
    assert.equal(KEYS.image("gif"), "tenants/tenant-1/drive-renditions/obj-1/model.gif");
  });

  it("names the rendition after the original, with the rendition's extension", () => {
    assert.equal(mod.modelRenditionFilename("scan.PNG", "image/png"), "scan.png");
    assert.equal(mod.modelRenditionFilename("規格票.jpeg", "image/jpeg"), "規格票.jpg");
    assert.equal(mod.modelRenditionFilename("noext", "image/webp"), "noext.webp");
    assert.equal(mod.modelRenditionFilename("archive.tar.gz", "image/gif"), "archive.tar.gif");
    assert.equal(mod.modelRenditionFilename(".png", "image/png"), "image.png");
    assert.equal(mod.modelRenditionFilename("odd.bmp", "image/x-unknown"), "odd.jpg");
  });
});

describe("resolveModelSource", () => {
  it("serves the original without touching storage when it is not a fittable image", async () => {
    const { store, calls } = fakeStore();
    for (const mime of ["application/pdf", "image/heic", "text/plain", null]) {
      const result = await mod.resolveModelSource(source({ mime_type: mime }), { store });
      assert.deepEqual(result, ORIGINAL);
    }
    assert.equal(calls.length, 0);
  });

  it("serves the original without probing when it is too large to render", async () => {
    const { store, calls } = fakeStore();
    const result = await mod.resolveModelSource(
      source({ size_bytes: mod.MAX_RENDITION_SOURCE_BYTES + 1 }),
      { store },
    );
    assert.deepEqual(result, ORIGINAL);
    assert.equal(calls.length, 0);
  });

  it("serves an image under the limits as the original and remembers that", async () => {
    const original = await png(100, 100);
    const { store, calls, map, reset } = fakeStore({ [ORIGINAL_KEY]: original });

    const first = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(first, ORIGINAL);
    assert.deepEqual(
      calls.map((c) => c.op),
      ["get", "getRange", "put"],
      "verdict miss, one header probe, one verdict write — never the whole object",
    );
    const verdict = verdictOf(map);
    assert.ok(verdict);
    assert.deepEqual(verdict.source, { width: 100, height: 100 });
    assert.equal(verdict.rendition, null);
    assert.equal(verdict.etag, "etag-1");
    assert.ok(!map.has(RENDITION_KEY), "nothing rendered");

    reset();
    const second = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(second, ORIGINAL);
    assert.deepEqual(calls.map((c) => c.op), ["get"], "a cached verdict costs one read");
  });

  it("renders, stores and serves a rendition for an image over the limits, then serves it from cache", async () => {
    const original = await png(300, 200);
    const { store, calls, map, reset } = fakeStore({ [ORIGINAL_KEY]: original });

    const first = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(first, rendition());
    assert.deepEqual(
      calls.map((c) => c.op),
      ["get", "getRange", "get", "put", "put"],
      "verdict miss, header probe, full read, rendition write, verdict write",
    );
    const stored = map.get(RENDITION_KEY);
    assert.ok(stored);
    assert.equal(stored.contentType, "image/png");
    const meta = await sharp(stored.bytes).metadata();
    assert.deepEqual({ width: meta.width, height: meta.height, format: meta.format }, {
      width: 128,
      height: 85,
      format: "png",
    });
    const verdict = verdictOf(map);
    assert.ok(verdict?.rendition);
    assert.deepEqual(verdict.source, { width: 300, height: 200 });
    assert.equal(verdict.rendition.key, RENDITION_KEY);
    assert.equal(verdict.rendition.contentType, "image/png");
    assert.equal(verdict.rendition.maxDimension, MAX_DIMENSION);
    assert.equal(verdict.rendition.bytes, stored.bytes.byteLength);

    reset();
    const second = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(second, rendition());
    assert.deepEqual(calls.map((c) => c.op), ["get"], "cache hit: no probe, no render");
  });

  it("ignores a verdict whose etag no longer matches the row and probes again", async () => {
    const original = await png(100, 100);
    const { store, calls, map, reset } = fakeStore({ [ORIGINAL_KEY]: original });
    await mod.resolveModelSource(source({ etag: "old" }), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.equal(verdictOf(map)?.etag, "old");

    reset();
    await mod.resolveModelSource(source({ etag: "new" }), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.ok(calls.some((c) => c.op === "getRange"), "re-probed");
    assert.equal(verdictOf(map)?.etag, "new");
  });

  it("re-checks cached dimensions against the current limits, rendering from the cached probe", async () => {
    const original = await png(300, 200);
    const { store, calls, map, reset } = fakeStore({ [ORIGINAL_KEY]: original });
    // Generous limits first: the 300x200 fits, verdict says "original".
    const loose = await mod.resolveModelSource(source(), {
      store,
      limits: { maxPatches: 1000, maxSidePx: 4000 },
      maxDimension: MAX_DIMENSION,
    });
    assert.deepEqual(loose, ORIGINAL);
    assert.equal(verdictOf(map)?.rendition, null);

    // Tightened limits: same verdict, now over — render without re-probing.
    reset();
    const tight = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(tight, rendition());
    assert.ok(!calls.some((c) => c.op === "getRange"), "the cached dimensions were reused");
    assert.ok(map.has(RENDITION_KEY));
  });

  it("re-renders when the cached rendition was made at a different cap", async () => {
    const original = await png(300, 200);
    const { store, map, reset } = fakeStore({ [ORIGINAL_KEY]: original });
    await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.ok(map.get(RENDITION_KEY));

    reset();
    const result = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: 64 });
    assert.deepEqual(result, rendition());
    const meta = await sharp(map.get(RENDITION_KEY)!.bytes).metadata();
    assert.equal(meta.width, 64);
    assert.equal(verdictOf(map)?.rendition?.maxDimension, 64);
  });

  it("falls back to the whole object when the head is not enough to read the header", async () => {
    const original = await png(300, 200);
    const base = fakeStore({ [ORIGINAL_KEY]: original });
    // A head that decodes as nothing, whatever the range asked for.
    const store: ModelRenditionStore = {
      ...base.store,
      getRange: async (key) => {
        base.calls.push({ op: "getRange", key });
        return new TextEncoder().encode("garbage");
      },
    };
    const result = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(result, rendition());
    assert.deepEqual(verdictOf(base.map)?.source, { width: 300, height: 200 });
  });

  it("serves the original, caching nothing, when the bytes are not an image", async () => {
    const { store, map } = fakeStore({
      [ORIGINAL_KEY]: new TextEncoder().encode("definitely not a png"),
    });
    const result = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(result, ORIGINAL);
    assert.ok(!map.has(KEYS.verdict));
  });

  it("serves the original when the original is missing from storage", async () => {
    const { store } = fakeStore();
    const result = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(result, ORIGINAL);
  });

  it("serves the original when storage fails, instead of failing the fetch", async () => {
    const store: ModelRenditionStore = {
      getRange: async () => {
        throw new Error("R2 down");
      },
      get: async () => {
        throw new Error("R2 down");
      },
      put: async () => {
        throw new Error("R2 down");
      },
    };
    const result = await mod.resolveModelSource(source(), { store, limits: LIMITS, maxDimension: MAX_DIMENSION });
    assert.deepEqual(result, ORIGINAL);
  });

  /** The byte ranges one resolve asks the store for. */
  async function probedRanges(sizeBytes: number | null): Promise<Array<[number, number]>> {
    const original = await png(100, 100);
    const ranges: Array<[number, number]> = [];
    const base = fakeStore({ [ORIGINAL_KEY]: original });
    const store: ModelRenditionStore = {
      ...base.store,
      getRange: async (key, start, end) => {
        ranges.push([start, end]);
        return base.store.getRange(key, start, end);
      },
    };
    await mod.resolveModelSource(source({ size_bytes: sizeBytes }), {
      store,
      limits: LIMITS,
      maxDimension: MAX_DIMENSION,
    });
    return ranges;
  }

  it("probes with a bounded range read", async () => {
    assert.deepEqual(await probedRanges(mod.PROBE_HEAD_BYTES * 4), [[0, mod.PROBE_HEAD_BYTES - 1]]);
    assert.deepEqual(await probedRanges(null), [[0, mod.PROBE_HEAD_BYTES - 1]], "a size we do not know");
  });

  // The local edition's file store never answers a range that runs past the
  // end of the file, so a small picture held up every send by 30 seconds.
  it("never asks for bytes past the end of a file shorter than the head", async () => {
    assert.deepEqual(await probedRanges(6777), [[0, 6776]]);
    assert.deepEqual(await probedRanges(1), [[0, 0]]);
    assert.deepEqual(await probedRanges(mod.PROBE_HEAD_BYTES), [[0, mod.PROBE_HEAD_BYTES - 1]]);
  });

  it("serves an empty file as the original without reading it", async () => {
    const { store, calls } = fakeStore({ [ORIGINAL_KEY]: new Uint8Array() });
    const result = await mod.resolveModelSource(source({ size_bytes: 0 }), {
      store,
      limits: LIMITS,
      maxDimension: MAX_DIMENSION,
    });
    assert.deepEqual(result, ORIGINAL);
    assert.equal(calls.length, 0);
  });
});

describe("parseVerdict", () => {
  it("rejects anything that is not a well-formed current verdict", () => {
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    assert.equal(mod.parseVerdict(null), null);
    assert.equal(mod.parseVerdict(new TextEncoder().encode("{not json")), null);
    assert.equal(mod.parseVerdict(enc({ v: 2, source: { width: 1, height: 1 }, rendition: null })), null);
    assert.equal(mod.parseVerdict(enc({ v: 1, source: { width: 0, height: 1 }, rendition: null })), null);
    assert.equal(
      mod.parseVerdict(enc({ v: 1, source: { width: 1, height: 1 }, rendition: { key: "k" } })),
      null,
      "a rendition block missing its dimensions or type is not trusted",
    );
  });

  it("round-trips a verdict", () => {
    const verdict = {
      v: 1,
      etag: null,
      source: { width: 300, height: 200 },
      rendition: {
        key: "k",
        contentType: "image/jpeg",
        width: 128,
        height: 85,
        bytes: 10,
        maxDimension: 128,
      },
      createdAt: "2026-09-10T00:00:00.000Z",
    };
    assert.deepEqual(mod.parseVerdict(new TextEncoder().encode(JSON.stringify(verdict))), verdict);
  });
});
