import { isAbsolute, relative, resolve, sep } from "node:path";

import { landingPath, realOrResolved } from "../fs-landing.js";

export { landingPath } from "../fs-landing.js";

import {
  currentWorkspaceScope,
  scopeAllowsPath,
  workspaceScopingActive,
  type WorkspaceScope,
} from "../workspace-scope.js";

export async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

/**
 * Project bundles each agent may reach besides its own root, recorded by
 * `workspaceFor` from the same list its filesystem tools get as
 * `allowedPaths`. An agent with no entry reaches its own root only.
 */
const projectRootsByAgentRoot = new Map<string, string[]>();

export function setAgentProjectRoots(agentRoot: string, projectRoots: string[]): void {
  projectRootsByAgentRoot.set(resolve(agentRoot), projectRoots.map((root) => resolve(root)));
}

/** The Project bundles an agent is a member of (empty until its workspace was built). */
export function agentProjectRoots(agentRoot: string): string[] {
  return projectRootsByAgentRoot.get(resolve(agentRoot)) ?? [];
}

/**
 * Resolve a workspace-relative path under `agentRoot`, rejecting absolute
 * paths and any `../` escape so a tool can only ever touch files inside the
 * calling agent's own workspace — the same root the filesystem and
 * execute_command tools use, so paths the agent wrote resolve unchanged.
 *
 * The check follows symlinks, dangling ones included: these tools run in the
 * server, outside the command sandbox, so a link the agent made in its own
 * folder (`ln -s /home/mastra/data/mastra.db x`) must not carry a read or a
 * write anywhere the sandbox hides. A link may lead into one of the agent's
 * Projects, which is how the runtime mounts them.
 *
 * Shared by every tool that takes a path from the model (zengin_ocr,
 * gpt_ocr, data_table, the media tools): a containment check is exactly the
 * kind of thing that must not exist in two subtly different copies.
 */
export function resolveContainedWorkspacePath(
  agentRoot: string,
  relPath: string,
  scope = activeScope(),
): string {
  if (isAbsolute(relPath)) {
    throw new Error(`Use a workspace-relative path, not an absolute one: "${relPath}".`);
  }
  const abs = resolve(agentRoot, relPath);
  const rel = relative(agentRoot, abs);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path "${relPath}" escapes the workspace root.`);
  }
  const roots = [agentRoot, ...(projectRootsByAgentRoot.get(resolve(agentRoot)) ?? [])].map(realOrResolved);
  const landing = landingPath(abs);
  if (!roots.some((root) => landing === root || landing.startsWith(`${root}${sep}`))) {
    throw new Error(`Path "${relPath}" links outside the workspace root.`);
  }
  // Same per-person/per-conversation view as the file tools (workspace-scope.ts).
  if (scope) {
    const landed = relative(realOrResolved(agentRoot), landing);
    const visible = (r: string) =>
      r.startsWith("..") || isAbsolute(r) || scopeAllowsPath(scope, agentRoot, r, { ancestor: false });
    if (!visible(rel) || !visible(landed)) {
      throw new Error(`Path "${relPath}" belongs to another person or conversation and isn't available here.`);
    }
  }
  return abs;
}

/**
 * The scope to enforce: the tool call's own, or nothing personal at all when
 * scoping is on but the call carries none (fail closed).
 */
function activeScope(): WorkspaceScope | null {
  if (!workspaceScopingActive()) return null;
  return currentWorkspaceScope() ?? { kind: "none", key: "none" };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function describeError(value: unknown): string {
  if (isRecord(value) && typeof value.error === "string") return value.error;
  if (typeof value === "string") return truncate(value, 240);
  return "unknown error";
}

export function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * `trigger_kind` stamped on a dispatched run's context (see agent-run.ts) —
 * the marker other tools read to tell "I am a teammate doing dispatched work"
 * from "I am in a chat with a person".
 *
 * It lives HERE, in a leaf module, rather than in agent-run.ts: ask-user.ts
 * needs it, and importing it from agent-run.ts closes the cycle
 * ask-user → agent-run → agent-admin → ask-user, which fails at load with a
 * TDZ ReferenceError rather than anything that reads like a cycle.
 */
export const DISPATCH_TRIGGER_KIND = "agent_dispatch";
