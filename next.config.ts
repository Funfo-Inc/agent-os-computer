import path from "node:path";

import type { NextConfig } from "next";

import { parseOrigin, SHARE_HOST_PATHS } from "./src/lib/api/share-origin";

// The share domain (docs/public-file-sharing.md#the-share-domain): free shares
// from a Mac, on an address of their own. It answers only the share page and
// what that page loads; anything else there goes to the app.
const shareOrigin = parseOrigin(process.env.PUBLIC_SHARE_ORIGIN);
const shareHost = shareOrigin ? new URL(shareOrigin).host.replace(/\./g, "\\.") : null;
const appOrigin = parseOrigin(process.env.APP_URL);

const nextConfig: NextConfig = {
  async redirects() {
    if (!shareHost) return [];
    return [{
      source: `/:path((?!${SHARE_HOST_PATHS}).*)`,
      has: [{ type: "host", value: shareHost }],
      destination: appOrigin ? `${appOrigin}/` : "/p/files/not-found",
      permanent: false,
    }];
  },
  async headers() {
    return [
      // A shared file's frame stays a frame of this site: a page inside it
      // can't swap itself for another site's page under our header.
      { source: "/p/files/:publicId", headers: [{ key: "Content-Security-Policy", value: "frame-src 'self' blob:" }] },
      ...(shareHost ? [{
        source: "/:path*",
        has: [{ type: "host" as const, value: shareHost }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      }] : []),
    ];
  },
  // The local edition's VM packs the web app as an image (local/vm). A
  // standalone build carries a small server and only the packages it loads,
  // where the whole project with every package was 2.3 GB unpacked. Only that
  // build asks for it (local/vm/build-web-image.sh); the cloud build is as before.
  output: process.env.NEXT_OUTPUT_STANDALONE === "1" ? "standalone" : undefined,
  // `pg` / `@mastra/*` are Node-only libraries for the serverless agent lane's
  // Postgres store — keep them external so Next never tries to bundle them.
  serverExternalPackages: [
    "@copilotkit/runtime",
    "pg",
    "@mastra/pg",
    "@mastra/core",
    "@mastra/memory",
    "@mastra/mcp",
  ],
  // Pin the Turbopack root to this project. Without this, Next 16 walks up
  // looking for a lockfile and gets confused by:
  //   - a stray ~/package-lock.json (no package.json next to it), and
  //   - this project's pnpm-workspace.yaml.
  // The wrong root makes the CSS resolver search ~/ for `tailwindcss` and
  // every page render dies with "Can't resolve 'tailwindcss'".
  // See node_modules/next/dist/.../turbopack.md → "Root directory".
  turbopack: {
    root: path.resolve(__dirname),
  },
  // The browser's copy of "this is a local edition" (`isLocalEdition()`), fixed
  // when the web app is built or the dev server starts. A local edition is a
  // build of its own, made by `local/up.sh`.
  env: {
    NEXT_PUBLIC_AGENT_OS_EDITION: process.env.RUNTIME_VM_PROVIDER === "local" ? "local" : "",
  },
};

export default nextConfig;
