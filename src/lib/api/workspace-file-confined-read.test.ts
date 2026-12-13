import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const run = promisify(execFile);
let root = "";
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});
stub("../runtime/client", {
  // An image older than the computer's own read endpoint: the route does not
  // exist (404), which is the one case that reaches the exec script.
  tenantRuntimeFetch: async () => ({ response: new Response("404 Not Found", { status: 404 }) }),
  runtimeExec: async (_tenant: string, script: string) => {
    // Execute the actual generated read script against a disposable filesystem.
    return run("bash", ["-c", script.replace(/^AGENT_ROOT=.*$/m, `AGENT_ROOT=${JSON.stringify(root)}`)]);
  },
});

test("public snapshot reads reject symlinks outside the owner's subtree", async () => {
  root = await mkdtemp(join(tmpdir(), "file-share-read-"));
  try {
    await mkdir(join(root, "users/me"), { recursive: true });
    await mkdir(join(root, "users/alice"), { recursive: true });
    await writeFile(join(root, "users/me/own.html"), "own report");
    await writeFile(join(root, "users/alice/private.html"), "private report");
    await symlink("../alice/private.html", join(root, "users/me/leak.html"));
    await symlink("../alice", join(root, "users/me/linked-directory"));
    await symlink("own.html", join(root, "users/me/own-alias.html"));
    const { readAgentWorkspaceFile } = await import("./workspace-file-read");
    const options = { includeBase64: true, maxBytes: 1024, confinedTo: "users/me" };
    for (const path of ["users/me/leak.html", "users/me/linked-directory/private.html"]) {
      const result = await readAgentWorkspaceFile("tenant", "agent", path, options);
      assert.equal(result.error, "path escapes own file area");
      assert.equal(result.base64, undefined);
    }
    const own = await readAgentWorkspaceFile("tenant", "agent", "users/me/own-alias.html", options);
    assert.equal(Buffer.from(own.base64!, "base64").toString(), "own report");
  } finally { await rm(root, { recursive: true, force: true }); }
});
