import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { sanitizeWorkspaceSegment } from "../config.js";
import { WORKSPACE_CONVERSATION_CONTEXT_KEY, scopeAllowsPath, workspaceScopeFor } from "../workspace-scope.js";
import { resolveTodosPath } from "./todos.js";

function contextOf(entries: Record<string, unknown>) {
  const map = new Map(Object.entries(entries));
  const get = (key: string) => map.get(key);
  return { requestContext: { get } };
}

/** The list's path, and whether the run's own file scope lets it write there. */
function where(entries: Record<string, unknown>): { path: string; allowed: boolean } {
  const context = contextOf(entries);
  const path = resolveTodosPath(context);
  const scope = workspaceScopeFor(context.requestContext);
  return { path, allowed: scopeAllowsPath(scope, "/agents/pm", path, { ancestor: false }) };
}

describe("write_todos path", () => {
  it("keeps a web chat's list in its thread folder, as before", () => {
    const web = where({ user_email: "aki@example.com", session_id: "chat-1" });
    assert.equal(web.path, `users/${sanitizeWorkspaceSegment("aki@example.com", "anonymous")}/workspace/chat-1/.todos.json`);
    assert.equal(web.allowed, true);
  });

  it("puts a Project discussion turn's list in the conversation folder it may write", () => {
    const turn = where({ user_email: "hana.sato@example.com", [WORKSPACE_CONVERSATION_CONTEXT_KEY]: "topic:e31f70f1", trigger_kind: "project_topic" });
    assert.match(turn.path, /^users\/[^/]+\/workspace\/topic[^/]*e31f70f1\/\.todos\.json$/);
    assert.equal(turn.allowed, true);
  });

  it("gives a teammate run inside that conversation its own list, still inside the folder", () => {
    const child = where({
      user_email: "hana.sato@example.com",
      [WORKSPACE_CONVERSATION_CONTEXT_KEY]: "topic:e31f70f1",
      session_id: "agent-run-5109af7b",
    });
    assert.match(child.path, /\/workspace\/topic[^/]*e31f70f1\/agent-run-5109af7b\/\.todos\.json$/);
    assert.equal(child.allowed, true);
  });

  it("uses a Lark sender's own folder instead of a shared anonymous one", () => {
    const dm = where({ channel: { platform: "lark", userId: "ou_abc", channelId: "oc_dm", isDM: true } });
    assert.match(dm.path, /^users\/lark-ou_abc\/workspace\/\.todos\.json$/);
    assert.equal(dm.allowed, true);
    const group = where({ channel: { platform: "lark", userId: "ou_abc", channelId: "oc_group", isDM: false } });
    assert.match(group.path, /^users\/lark-ou_abc\/workspace\/oc_group\/\.todos\.json$/);
    assert.equal(group.allowed, true);
  });
});
