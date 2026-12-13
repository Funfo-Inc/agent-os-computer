import type { HonoBindings, HonoVariables } from "@mastra/hono";
import type { Hono } from "hono";
import { lstat, readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { RuntimeState } from "../agents.js";
import { readWorkspaceFile, renderWorkspaceFileAsPdf, type UploadTarget } from "../workspace-file-io.js";
import {
  agentWorkspaceRoot,
  allowedLanding,
  lexicalWorkspacePath,
  LINKS_OUTSIDE,
  realRootsFor,
} from "../workspace-path-guard.js";

type RuntimeApp = Hono<{ Bindings: HonoBindings; Variables: HonoVariables }>;

export function registerWorkspaceRoutes(
  app: RuntimeApp,
  input: { root: string; state: RuntimeState },
): void {
  const { root, state } = input;

  // Workspace browser endpoints. Read-only. Mastra's stock /api/workspaces/*
  // routes don't work for us because we configure `filesystem` as a
  // per-request resolver (so `workspace.filesystem` is undefined at the
  // HTTP layer). These endpoints walk the on-disk agent workspace
  // directly so the chat UI can render a tree + preview without invoking
  // the agent. Listings are agent-scoped (not per-user) so the operator
  // can see the full state of `agents/<slug>/` — `users/<id>/workspace`
  // subtrees, `reference/`, `skills/`, and anything else the agent writes.
  app.get("/admin/agents/:agentId/workspace", async (c) => {
    const agentId = c.req.param("agentId");
    const row = state.rows.find((agent) => agent.slug === agentId);
    if (!row) return c.json({ error: `unknown agent ${agentId}` }, 404);

    const subPath = c.req.query("path") ?? "";
    const agentRoot = agentWorkspaceRoot(root, agentId);
    const target = agentRoot ? lexicalWorkspacePath(agentRoot, subPath) : null;
    if (!agentRoot || !target) {
      return c.json({ error: "path escapes agent workspace" }, 400);
    }

    try {
      const targetStat = await stat(target);
      if (!targetStat.isDirectory()) {
        return c.json({ error: "path is not a directory" }, 400);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return c.json({ root: agentRoot, path: "", entries: [] });
      }
      throw err;
    }
    // The directory asked for must really be one of the agent's own (a link
    // in the path could lead anywhere the server can read).
    const roots = await realRootsFor(agentRoot);
    if (!roots || !(await allowedLanding(agentRoot, roots, target))) {
      return c.json({ error: LINKS_OUTSIDE }, 400);
    }

    const entries = await listTree(target, { agentRoot, roots }, 0);
    return c.json({
      root: agentRoot,
      path: relative(agentRoot, target).split(sep).join("/"),
      entries,
    });
  });

  app.get("/admin/agents/:agentId/workspace/file", async (c) => {
    const agentId = c.req.param("agentId");
    const row = state.rows.find((agent) => agent.slug === agentId);
    if (!row) return c.json({ error: `unknown agent ${agentId}` }, 404);

    const requested = c.req.query("path");
    if (typeof requested !== "string" || requested.length === 0) {
      return c.json({ error: "path is required" }, 400);
    }
    // The same guarded read as `file/read` below (a preview: text up to
    // 256 KiB, or `binary`), so a link in the agent's folder cannot carry
    // this older endpoint outside it either.
    const result = await readWorkspaceFile(root, agentId, { path: requested });
    if (result.error) {
      const status = result.error === "file not found" ? 404 : 400;
      return c.json({ error: result.error }, status);
    }
    return c.json({
      path: result.path,
      size: result.size,
      modifiedAt: result.modifiedAt,
      truncated: result.truncated,
      binary: result.binary,
      content: result.binary ? null : (result.content ?? null),
    });
  });

  // The control plane's file reads (preview, whole file, relay to R2) and
  // LibreOffice renders, answering with the JSON its exec scripts print, so
  // opening a file no longer depends on the provider's exec. Domain errors
  // (`file not found`, `file too large for preview`, …) come back as 200 with
  // `error`, exactly like the scripts; anything else non-200 makes the control
  // plane fall back to exec. See workspace-file-io.ts.
  app.post("/admin/agents/:agentId/workspace/file/read", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body || typeof body.path !== "string" || !body.path) {
      return c.json({ error: "path is required" }, 400);
    }
    const result = await readWorkspaceFile(root, c.req.param("agentId"), {
      path: body.path,
      includeBase64: body.includeBase64 === true,
      maxBytes: typeof body.maxBytes === "number" ? body.maxBytes : undefined,
      uploadTo: uploadTarget(body.uploadTo),
      confinedTo: typeof body.confinedTo === "string" && body.confinedTo ? body.confinedTo : undefined,
    }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    return c.json(result);
  });

  app.post("/admin/agents/:agentId/workspace/file/render-pdf", async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body || typeof body.path !== "string" || !body.path) {
      return c.json({ error: "path is required" }, 400);
    }
    const result = await renderWorkspaceFileAsPdf(root, c.req.param("agentId"), {
      path: body.path,
      uploadTo: uploadTarget(body.uploadTo),
    }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    return c.json(result);
  });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = (await request.json().catch(() => null)) as unknown;
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

function uploadTarget(value: unknown): UploadTarget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { url, contentType } = value as Record<string, unknown>;
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return undefined;
  return { url, contentType: typeof contentType === "string" && contentType ? contentType : "application/octet-stream" };
}

type TreeEntry = {
  name: string;
  path: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string | null;
  children?: TreeEntry[];
};

const TREE_MAX_DEPTH = 6;
const TREE_MAX_ENTRIES = 1_000;
const SKIP_NAMES = new Set([".git", "node_modules", ".DS_Store"]);

type TreeScope = {
  agentRoot: string;
  roots: { realAgentRoot: string; realProjectRoots: string[] };
};

async function listTree(
  dir: string,
  scope: TreeScope,
  depth: number,
  budget: { count: number } = { count: 0 },
): Promise<TreeEntry[]> {
  if (depth > TREE_MAX_DEPTH) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  names.sort((a, b) => a.localeCompare(b));
  const entries: TreeEntry[] = [];
  for (const name of names) {
    if (SKIP_NAMES.has(name)) continue;
    if (budget.count >= TREE_MAX_ENTRIES) break;
    budget.count += 1;
    const absolute = join(dir, name);
    let info;
    try {
      info = await lstat(absolute);
      if (info.isSymbolicLink()) {
        // Show a link only when it leads somewhere this listing may show:
        // the agent's own files, or a Project the runtime linked in.
        if (!(await allowedLanding(scope.agentRoot, scope.roots, absolute))) continue;
        info = await stat(absolute);
      }
    } catch {
      continue;
    }
    const relPath = relative(scope.agentRoot, absolute).split(sep).join("/");
    if (info.isDirectory()) {
      entries.push({
        name,
        path: relPath,
        type: "directory",
        size: null,
        modifiedAt: info.mtime.toISOString(),
        children: await listTree(absolute, scope, depth + 1, budget),
      });
    } else if (info.isFile()) {
      entries.push({
        name,
        path: relPath,
        type: "file",
        size: info.size,
        modifiedAt: info.mtime.toISOString(),
      });
    }
  }
  return entries;
}
