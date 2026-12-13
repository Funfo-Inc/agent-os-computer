import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  classifyListPath,
  filterOwnListing,
  resolveWorkspaceAccess,
} from "@/lib/api/workspace-file-access";
import { runtimeExec, tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRootShell } from "@/lib/runtime/computer-root";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Lists the agent-level workspace directly through the agent computer's filesystem.
 *
 * We intentionally do not proxy through the Mastra runtime here: the workspace
 * panel is an operator/control-plane view and should still work if the runtime
 * package running on the agent computer is older than the Next.js app. Raw paths like
 * `users/<uuid>/workspace/haiku.txt` are preserved for preview requests, but
 * we add display-only fields that replace user ids with tenant member emails.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { searchParams } = new URL(request.url);
  const agentSlug = searchParams.get("agent");
  if (!agentSlug || agentSlug.trim().length === 0) {
    return NextResponse.json(
      { error: "agent is required" },
      { status: 400, headers: NO_STORE },
    );
  }
  const subPath = searchParams.get("path") ?? "";

  // Workspace membership alone is not enough: this tree exposes every member's
  // private per-user files. Scope the view to what THIS caller may see.
  const access = await resolveWorkspaceAccess({
    tenantId: tenant.tenantId,
    agentSlug,
    userId: tenant.userId,
    userEmail: tenant.userEmail,
    role: tenant.role,
  });
  if (!access.ok) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status, headers: NO_STORE },
    );
  }

  // Scoped member: authorize the requested subpath first, then list and prune
  // to the shared trees + only their own `users/<segment>/`, decorating solely
  // their own segment (never enumerate other members' emails).
  const kind = classifyListPath(subPath, access.segments);
  if (kind === "deny") {
    return NextResponse.json(
      { error: "you can only browse your own workspace" },
      { status: 403, headers: NO_STORE },
    );
  }
  const body = await listAgentWorkspace(tenant.tenantId, agentSlug, subPath);
  if ("asleep" in body) {
    return NextResponse.json({ asleep: true }, { status: 503, headers: NO_STORE });
  }
  if (body.error) {
    return NextResponse.json(body, { status: 400, headers: NO_STORE });
  }
  const entries =
    kind === "pass"
      ? body.entries
      : filterOwnListing(body.entries ?? [], kind, access.segments);
  return NextResponse.json(
    maskWorkspaceUserIds(
      { ...body, entries },
      ownSegmentLabels(access.segments, tenant.userEmail),
      await tenantProjectLabels(tenant.tenantId),
    ),
    { headers: NO_STORE },
  );
}

/** Label map for a scoped member: only their own segment(s) → their email. */
function ownSegmentLabels(
  segments: Set<string>,
  userEmail: string | null,
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const seg of segments) labels.set(seg, userEmail ?? seg);
  return labels;
}

type WorkspaceEntry = {
  name: string;
  path: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string | null;
  children?: WorkspaceEntry[];
};

type WorkspaceDisplayEntry = WorkspaceEntry & {
  displayName: string;
  displayPath: string;
  /** Set on a `projects/<id>` directory: the Project this mount points at, so
   * the tree can offer to open it without re-parsing the path. */
  projectId?: string;
  children?: WorkspaceDisplayEntry[];
};

type WorkspaceListResponse = {
  root?: string;
  path?: string;
  entries?: WorkspaceEntry[];
  error?: string;
};

type WorkspaceDisplayResponse = Omit<WorkspaceListResponse, "entries"> & {
  entries?: WorkspaceDisplayEntry[];
};

async function listAgentWorkspace(
  tenantId: string,
  agentSlug: string,
  subPath: string,
): Promise<WorkspaceListResponse | { asleep: true }> {
  // Runtimes >= 0.5.2 serve the tree over HTTP (in-process fs walk, ~ms).
  // Older images don't have the endpoint (404) — fall back to the exec-based
  // listing below (a provider exec session, 3-5s). The GET is passive, which
  // doubles as the asleep check: a scaled-to-zero runtime yields a synthetic
  // 503 instead of being woken, and a tree view doesn't pin the idle clock.
  try {
    const { response } = await tenantRuntimeFetch(
      tenantId,
      `/admin/workspace/tree?agent=${encodeURIComponent(agentSlug)}&path=${encodeURIComponent(subPath)}`,
    );
    if (response.headers.get("X-Runtime-Asleep") === "1") return { asleep: true };
    if (response.ok || response.status === 400) {
      return (await response.json()) as WorkspaceListResponse;
    }
  } catch {
    // Network-level failure — let the exec path surface the real error.
  }
  return listAgentWorkspaceViaExec(tenantId, agentSlug, subPath);
}

async function listAgentWorkspaceViaExec(
  tenantId: string,
  agentSlug: string,
  subPath: string,
): Promise<WorkspaceListResponse> {
  const subPathB64 = Buffer.from(subPath, "utf8").toString("base64");
  const { stdout } = await runtimeExec(
    tenantId,
    String.raw`set -euo pipefail
AGENT_ROOT=${agentRootShell(agentSlug)}
SUBPATH_B64=${JSON.stringify(subPathB64)}
export AGENT_ROOT SUBPATH_B64
node <<'NODE'
const fs = require('node:fs/promises');
const path = require('node:path');

const root = process.env.AGENT_ROOT;
const requested = Buffer.from(process.env.SUBPATH_B64 || '', 'base64')
  .toString('utf8')
  .replace(/^[/\\]+/, '');
const target = path.resolve(root, requested);
const maxDepth = 12;
const maxEntries = 1000;
const skip = new Set(['.git', 'node_modules', '.DS_Store']);
let count = 0;

function rel(p) {
  return path.relative(root, p).split(path.sep).join('/');
}

async function listTree(dir, depth) {
  if (depth > maxDepth || count >= maxEntries) return [];
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  names.sort((a, b) => a.localeCompare(b));
  const entries = [];
  for (const name of names) {
    if (skip.has(name) || count >= maxEntries) continue;
    const absolute = path.join(dir, name);
    let info;
    try {
      info = await fs.stat(absolute);
    } catch {
      continue;
    }
    // Dot-directories are tool internals (a browser agent's Chromium profile
    // alone exceeds maxEntries) — skip them, mirroring the runtime endpoint.
    if (info.isDirectory() && name.startsWith('.')) continue;
    count += 1;
    const item = {
      name,
      path: rel(absolute),
      type: info.isDirectory() ? 'directory' : 'file',
      size: info.isDirectory() ? null : info.size,
      modifiedAt: info.mtime.toISOString(),
    };
    if (info.isDirectory()) item.children = await listTree(absolute, depth + 1);
    if (info.isDirectory() || info.isFile()) entries.push(item);
  }
  // Newest-first by last-modified time (mirrors the runtime endpoint); fall
  // back to name for ties. The readdir sort above only gave a stable stat order.
  entries.sort((a, b) => {
    const ta = a.modifiedAt ? Date.parse(a.modifiedAt) : 0;
    const tb = b.modifiedAt ? Date.parse(b.modifiedAt) : 0;
    if (tb !== ta) return tb - ta;
    return a.name.localeCompare(b.name);
  });
  return entries;
}

(async () => {
  if (!(target === root || target.startsWith(root + path.sep))) {
    console.log('WORKSPACE_JSON:' + JSON.stringify({ error: 'path escapes agent workspace' }));
    return;
  }
  try {
    const info = await fs.stat(target);
    if (!info.isDirectory()) {
      console.log('WORKSPACE_JSON:' + JSON.stringify({ error: 'path is not a directory' }));
      return;
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      console.log('WORKSPACE_JSON:' + JSON.stringify({ root, path: '', entries: [] }));
      return;
    }
    throw error;
  }
  console.log('WORKSPACE_JSON:' + JSON.stringify({
    root,
    path: rel(target),
    entries: await listTree(target, 0),
  }));
})().catch((error) => {
  console.log('WORKSPACE_JSON:' + JSON.stringify({ error: error.message || String(error) }));
});
NODE`,
  );
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((part) => part.startsWith("WORKSPACE_JSON:"));
  if (!line) throw new Error(`agent computer list returned no JSON marker: ${stdout.slice(0, 500)}`);
  return JSON.parse(line.slice("WORKSPACE_JSON:".length)) as WorkspaceListResponse;
}

/**
 * Swap the opaque ids in a listing for the names an operator recognizes:
 * `users/<uuid>` → the member's email, `projects/<uuid>` → the Project's name.
 * Both are mounted by id on the volume (the id is the stable key), so the tree
 * is the only place that has to translate.
 */
function maskWorkspaceUserIds(
  body: WorkspaceListResponse,
  userLabels: Map<string, string>,
  projectLabels: Map<string, string> = new Map(),
): WorkspaceDisplayResponse {
  return {
    ...body,
    path: body.path ? displayWorkspacePath(body.path, userLabels, projectLabels) : body.path,
    entries: body.entries?.map((entry) => maskWorkspaceEntry(entry, userLabels, projectLabels)),
  };
}

function maskWorkspaceEntry(
  entry: WorkspaceEntry,
  userLabels: Map<string, string>,
  projectLabels: Map<string, string>,
): WorkspaceDisplayEntry {
  const labelFor = (): string => {
    if (isUserDirectory(entry.path) && userLabels.has(entry.name)) {
      return userLabels.get(entry.name)!;
    }
    // A Project the caller can't see (or one deleted since the symlink was
    // made) keeps its id rather than inventing a name.
    if (isProjectDirectory(entry.path) && projectLabels.has(entry.name)) {
      return projectLabels.get(entry.name)!;
    }
    return entry.name;
  };
  return {
    ...entry,
    displayName: labelFor(),
    displayPath: displayWorkspacePath(entry.path, userLabels, projectLabels),
    // The id survives verbatim on `path`, which is what the runtime and every
    // file action address — only the display strings are translated.
    projectId: isProjectDirectory(entry.path) ? entry.name : undefined,
    children: entry.children?.map((child) => maskWorkspaceEntry(child, userLabels, projectLabels)),
  };
}

function displayWorkspacePath(
  path: string,
  userLabels: Map<string, string>,
  projectLabels: Map<string, string>,
): string {
  const parts = path.split("/");
  return parts
    .map((part, idx) => {
      if (idx === 0) return part;
      if (parts[idx - 1] === "users") return userLabels.get(part) ?? "Unknown user";
      if (parts[idx - 1] === "projects") return projectLabels.get(part) ?? part;
      return part;
    })
    .join("/");
}

function isUserDirectory(path: string): boolean {
  const parts = path.split("/");
  return parts.length === 2 && parts[0] === "users";
}

function isProjectDirectory(path: string): boolean {
  const parts = path.split("/");
  return parts.length === 2 && parts[0] === "projects";
}

/** Project id → name for this tenant. Only ids that actually appear in the
 * tree get used, so this never discloses a Project the agent isn't in. */
async function tenantProjectLabels(tenantId: string): Promise<Map<string, string>> {
  const { data } = await supabaseAdmin()
    .from("task_projects")
    .select("id, name")
    .eq("tenant_id", tenantId);
  return new Map((data ?? []).map((row) => [row.id as string, row.name as string]));
}
