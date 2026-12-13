import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  AgentConfigLinkError,
  ensurePlainFolderSync,
  PinHoldFullError,
  pinPlainFolderSync,
  type PinnedFolder,
} from "./agent-config-file.js";
import { sanitizeWorkspaceSegment } from "./config.js";

/**
 * Which slice of an agent's folder one request may touch.
 *
 * An agent keeps every person's files in its own folder, under
 * `users/<person>/workspace/<conversation>/`. A shared agent serves many
 * people, so without a scope Alice's turn could read Bob's files. The scope
 * narrows what the agent's commands (command-sandbox.ts), file tools
 * (scoped-filesystem.ts) and path-taking tools (tools/common.ts) see:
 *
 *   - person: a one-to-one chat, a scheduled task, a DM on a chat platform.
 *     The person's own `users/<person>/`, all of their conversations.
 *   - conversation: a group chat, a project discussion, or a viewer in someone
 *     else's shared thread. Only `users/<anyone>/workspace/<conversation>/`,
 *     i.e. this conversation's files whoever asked for them. No personal
 *     folder: a group member's message must not reach another member's files.
 *   - none: no identity (system paths). Nothing under `users/`.
 *
 * Everything outside `users/` (skills, config, sign-ins, project links) is the
 * agent's own shared area and stays visible. Per-scope HOME dirs under `.home/`
 * are visible to their own scope only.
 *
 * Files keep the paths they always had; only visibility depends on the scope.
 */
export type WorkspaceScope =
  | { kind: "person"; key: string; person: string }
  | { kind: "conversation"; key: string; person: string | null; conversation: string }
  | { kind: "none"; key: "none" };

type ContextReader = { get: (key: string) => unknown } | undefined;

/** Surfaces where several people talk to the agent in one conversation. */
const GROUP_TRIGGER_KINDS = new Set(["feed_channel", "project_topic", "project_artifact"]);

/**
 * Set on a dispatched child run (tools/agent-run.ts) whose parent worked in a
 * conversation scope, so delegating can't widen it back to the person.
 */
export const WORKSPACE_CONVERSATION_CONTEXT_KEY = "workspace_conversation";

const NONE: WorkspaceScope = { kind: "none", key: "none" };

/**
 * Resolve which `users/<segment>/workspace` the current request belongs to.
 *
 * Web chats carry the signed-in member's identity (`user_email` / `user_id`,
 * set by the control plane's chat route) plus the chat `session_id`. Channel
 * messages (Lark DMs/@mentions) carry neither — core's channel pipeline sets
 * only a `channel` entry ({ platform, userId: the platform sender id,
 * channelId, isDM }) — so channel senders used to share the bare agent root
 * with no per-user partitioning. Fall back to a `<platform>-<senderId>`
 * segment (e.g. `users/lark-ou_abc/workspace`) so each channel sender gets
 * the same by-convention isolation as web users. DMs skip the per-thread
 * subdir (a DM is one ongoing thread, and its channelId is typically the
 * sender's own open id); group chats scope work per chat via channelId.
 *
 * Returns null when the context has no usable identity — including Mastra's
 * empty run-setup invocation of the instruction callbacks, see the comment
 * inside `workspaceFor` for why callers must emit NOTHING in that case.
 */
export function resolveWorkspaceIdentity(
  requestContext: ContextReader,
): { workspaceUser: string; threadId: string } | null {
  const userEmail = requestContext?.get("user_email");
  const userId = requestContext?.get("user_id");
  // A dispatched child of a conversation-scoped run keeps writing into that
  // conversation's folder, not its own thread's.
  const conversation = requestContext?.get(WORKSPACE_CONVERSATION_CONTEXT_KEY);
  if (userEmail || userId) {
    return {
      workspaceUser: sanitizeWorkspaceSegment(userEmail ?? userId, "anonymous"),
      threadId: sanitizeWorkspaceSegment(conversation || requestContext?.get("session_id"), ""),
    };
  }
  const channel = requestContext?.get("channel");
  if (channel && typeof channel === "object") {
    const { platform, userId: senderId, channelId, isDM } = channel as {
      platform?: unknown;
      userId?: unknown;
      channelId?: unknown;
      isDM?: unknown;
    };
    if (
      typeof platform === "string" &&
      platform.trim() &&
      typeof senderId === "string" &&
      senderId.trim()
    ) {
      return {
        workspaceUser: sanitizeWorkspaceSegment(
          `${platform.trim()}-${senderId.trim()}`,
          "anonymous",
        ),
        threadId: isDM === false ? sanitizeWorkspaceSegment(channelId, "") : "",
      };
    }
  }
  return null;
}

/**
 * Where a channel turn's long-answer pages go (tools/html-link.ts): a `pages/`
 * folder inside what this turn may read. A DM sees the sender's whole folder;
 * a group chat only `users/<sender>/workspace/<chat>/`. Null without an identity.
 */
export function channelPageFolder(requestContext: ContextReader): string | null {
  const identity = resolveWorkspaceIdentity(requestContext);
  if (!identity) return null;
  const conversation = identity.threadId ? `${identity.threadId}/` : "";
  return `users/${identity.workspaceUser}/workspace/${conversation}pages/`;
}

/** Several people share this conversation, so personal folders stay out of it. */
function isSharedConversation(rc: ContextReader): boolean {
  if (typeof rc?.get(WORKSPACE_CONVERSATION_CONTEXT_KEY) === "string") return true;
  const trigger = rc?.get("trigger_kind");
  if (typeof trigger === "string" && GROUP_TRIGGER_KINDS.has(trigger)) return true;
  // On a shared web thread the chat route sets user_email to the thread
  // OWNER (whose folder holds the thread) and caller_email to whoever sent
  // this turn. A viewer's turn sees the thread, not the owner's other files.
  const caller = rc?.get("caller_email");
  const owner = rc?.get("user_email");
  if (typeof caller === "string" && typeof owner === "string" && caller.trim().toLowerCase() !== owner.trim().toLowerCase()) {
    return true;
  }
  const channel = rc?.get("channel");
  return !!channel && typeof channel === "object" && (channel as { isDM?: unknown }).isDM === false;
}

export function workspaceScopeFor(rc: ContextReader): WorkspaceScope {
  const identity = resolveWorkspaceIdentity(rc);
  if (!identity) return NONE;
  if (isSharedConversation(rc)) {
    // A group turn without a conversation id would otherwise land in the
    // asker's workspace root, which is personal: give it nothing personal.
    if (!identity.threadId) return NONE;
    return {
      kind: "conversation",
      // Per asker too: their own folder for the conversation is created and
      // bound for them, and a cached workspace must not hand Bob's turn a
      // sandbox built around Alice's folder.
      key: `c-${identity.threadId}--${identity.workspaceUser}`,
      person: identity.workspaceUser,
      conversation: identity.threadId,
    };
  }
  return { kind: "person", key: `p-${identity.workspaceUser}`, person: identity.workspaceUser };
}

/**
 * Whether a path (relative to the agent root, `/`-separated) is visible to
 * the scope. `ancestor` admits the directories that lead to a visible one
 * (`users/`, `users/<x>/workspace` for a conversation), so they can be listed.
 */
export function scopeAllowsPath(
  scope: WorkspaceScope,
  agentRoot: string,
  rel: string,
  options: { ancestor: boolean },
): boolean {
  const parts = rel.split(/[\\/]+/).filter((part) => part && part !== ".");
  if (parts[0] === ".home") {
    if (parts.length === 1) return options.ancestor;
    return parts[1] === scope.key;
  }
  if (parts[0] !== "users") return true;
  if (parts.length === 1) return options.ancestor;
  if (scope.kind === "none") return false;
  if (scope.kind === "person") return parts[1] === scope.person;
  if (parts.length >= 4) return parts[2] === "workspace" && parts[3] === scope.conversation;
  if (!options.ancestor) return false;
  // users/<x> or users/<x>/workspace: only on the way to this conversation.
  if (parts.length === 3 && parts[2] !== "workspace") return false;
  return existsSync(join(agentRoot, "users", parts[1]!, "workspace", scope.conversation));
}

/**
 * The folders under `users/` the scope may see, made where the scope writes
 * (so a command can save there on its first turn). For a conversation: every
 * participant's folder for it that exists, plus the asker's own.
 *
 * Each comes with which folder it is (`PinnedFolder`), and counts only when
 * it is a real folder reached through real folders. A person's own commands
 * can write `users/<person>/`, so they can leave a link where a conversation's
 * folder goes; the sandbox binds these by path and would have followed it out
 * of the agent's folder, to any place on the disk. A link where the asker's
 * own folder goes throws `AgentConfigLinkError`; another participant's is
 * left out, as if they had no folder for the conversation.
 */
export function scopeUserFolders(scope: WorkspaceScope, agentRoot: string): PinnedFolder[] {
  if (scope.kind === "none") return [];
  if (scope.kind === "person") {
    const dir = join(agentRoot, "users", scope.person);
    const folder = pinPlainFolderSync(agentRoot, dir, true);
    try {
      ensurePlainFolderSync(agentRoot, join(dir, "workspace"));
    } catch (error) {
      // Inside their own folder a person arranges things as they like.
      if (!(error instanceof AgentConfigLinkError)) throw error;
    }
    return folder ? [folder] : [];
  }
  if (scope.person) {
    pinPlainFolderSync(agentRoot, join(agentRoot, "users", scope.person, "workspace", scope.conversation), true);
  }
  let people: string[] = [];
  try {
    people = readdirSync(join(agentRoot, "users"));
  } catch {
    return [];
  }
  return people.flatMap((person) => {
    // A name with a line break in it cannot be told apart in the sandbox's own check.
    if (/[\r\n]/.test(person)) return [];
    const dir = join(agentRoot, "users", person, "workspace", scope.conversation);
    try {
      const folder = pinPlainFolderSync(agentRoot, dir, false);
      return folder ? [folder] : [];
    } catch (error) {
      // Not the asker's own folder: whatever someone did to theirs (made it
      // unreadable, say) leaves them out of this command, and must not stop
      // everyone else's. The asker's own was pinned above and fails loudly.
      if (person === scope.person || error instanceof PinHoldFullError) throw error;
      console.error(`[workspace-scope] left out ${dir}: ${(error as Error).message}`);
      return [];
    }
  });
}

/** `scopeUserFolders` as paths. */
export function scopeUserDirs(scope: WorkspaceScope, agentRoot: string): string[] {
  return scopeUserFolders(scope, agentRoot).map((folder) => folder.path);
}

/** The scope of the tool call in progress (set by `withWorkspaceScope`). */
const scopeStore = new AsyncLocalStorage<WorkspaceScope>();

export function currentWorkspaceScope(): WorkspaceScope | undefined {
  return scopeStore.getStore();
}

export function runInWorkspaceScope<T>(scope: WorkspaceScope, fn: () => T): T {
  return scopeStore.run(scope, fn);
}

/**
 * Whether per-request scoping is on in this process. It rides with the command
 * sandbox: without it, commands see the whole agent folder anyway.
 */
let scopingActive = false;

export function setWorkspaceScopingActive(active: boolean): void {
  scopingActive = active;
}

export function workspaceScopingActive(): boolean {
  return scopingActive;
}
