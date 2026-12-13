import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { NextRequest } from "next/server";
import { resolveRobots } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import ts from "typescript";

import robots from "./robots";

// The robots.txt the app serves, rendered by Next's own renderer.
const robotsTxt = resolveRobots(robots());

type Line = { allow: boolean; path: string };

/** The `User-Agent: *` group's Allow/Disallow lines, in file order. */
function starGroup(text: string): Line[] {
  const lines: Line[] = [];
  let inStar = false;
  for (const raw of text.split("\n")) {
    const [field, ...rest] = raw.split(":");
    const value = rest.join(":").trim();
    const key = field.trim().toLowerCase();
    if (key === "user-agent") inStar = value === "*";
    else if (inStar && (key === "allow" || key === "disallow")) {
      lines.push({ allow: key === "allow", path: value });
    }
  }
  return lines;
}

/** RFC 9309: the longest matching path wins, Allow on a tie. */
function allowedLongestMatch(lines: Line[], path: string): boolean {
  let best: Line | null = null;
  for (const line of lines) {
    if (!line.path || !path.startsWith(line.path)) continue;
    if (!best || line.path.length > best.path.length || (line.path.length === best.path.length && line.allow)) {
      best = line;
    }
  }
  return best?.allow ?? true;
}

const ATTACHMENT_URL_PATH =
  "/api/attachments/3f2c9a1e-7b4d-4c1a-9e2f-1a2b3c4d5e6f?u=u1&t=t1&exp=1900000000&sig=abc";

test("robots.txt lets a model provider fetch a signed chat file", () => {
  assert.equal(allowedLongestMatch(starGroup(robotsTxt), ATTACHMENT_URL_PATH), true);
});

test("robots.txt still closes the rest of the API, sign-in and embeds", () => {
  const lines = starGroup(robotsTxt);
  assert.equal(allowedLongestMatch(lines, "/api/tiktok/media/t/a/clip.mp4"), true);
  for (const path of [
    "/api/chat",
    "/api/runtime/channel-media",
    "/api/channel-media/t/2026-11/f.jpg",
    "/api/attachments-other",
    "/auth/callback",
    "/embed/abc",
  ]) {
    assert.equal(allowedLongestMatch(lines, path), false, path);
  }
  for (const path of ["/", "/p/some-page"]) {
    assert.equal(allowedLongestMatch(lines, path), true, path);
  }
});

// The attachments route, transpiled on its own with storage at its boundaries.
function loadAttachmentsRoute(mocks: Record<string, unknown>) {
  const filename = resolve(__dirname, "api/attachments/[objectId]/route.ts");
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const routeModule = { exports: {} as Record<string, unknown> };
  const require = createRequire(filename);
  runInNewContext(outputText, {
    module: routeModule,
    exports: routeModule.exports,
    require: (id: string) => (Object.hasOwn(mocks, id) ? mocks[id] : require(id)),
    URL,
    console: { ...console, warn: () => {} },
  }, { filename });
  return routeModule.exports as {
    GET: (request: NextRequest, ctx: { params: Promise<{ objectId: string }> }) => Promise<Response>;
  };
}

const OBJECT_ID = "3f2c9a1e-7b4d-4c1a-9e2f-1a2b3c4d5e6f";
const row = {
  id: OBJECT_ID,
  tenant_id: "t1",
  owner_user_id: "u1",
  kind: "file",
  status: "ready",
  r2_key: "drive/t1/u1/photo.jpg",
  filename: "photo.jpg",
  mime_type: "image/jpeg",
  trashed_at: null,
  etag: "e",
  size_bytes: 10,
};

function routeWith(verified: boolean) {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  return loadAttachmentsRoute({
    "@/lib/r2/attachment-proxy": {
      verifyAttachmentProxyUrl: () =>
        verified ? { ok: true, claims: { tenantId: "t1", userId: "u1" } } : { ok: false, reason: "bad-signature" },
      readAttachmentVariant: () => "model",
    },
    "@/lib/drive/model-rendition": {
      resolveModelSource: async () => ({ key: row.r2_key, rendered: false }),
      modelRenditionFilename: (name: string) => name,
    },
    "@/lib/r2/client": { presignGet: async () => "https://r2.example/presigned" },
    "@/lib/supabase/server": { supabaseAdmin: () => ({ from: () => query }) },
  });
}

const call = (route: ReturnType<typeof routeWith>) =>
  route.GET(new NextRequest(`https://www.agent-os.sh${ATTACHMENT_URL_PATH}`), {
    params: Promise.resolve({ objectId: OBJECT_ID }),
  });

test("a signed chat file redirects with noindex and no caching", async () => {
  const response = await call(routeWith(true));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "https://r2.example/presigned");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
});

test("a refused chat file link also says noindex", async () => {
  const response = await call(routeWith(false));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
});
