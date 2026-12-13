import { larkLaneComplete } from "@/lib/agents/lark-auth";
import type { ConnectionLaneId } from "@/lib/connections/lanes";

/**
 * What a client is told about one account of one agent: is it connected, and
 * as whom. The same reading the web app's connection chips give a member
 * (`laneStateFor` and `laneIdentity` in
 * src/components/agents/connections-checklist.tsx), with one difference: a
 * client's conversation has no member behind it, so an account that is only
 * the owner's own never counts (docs/security/connection-fallback.md).
 *
 * Pure: the loader (./connections.ts) and the tests use it.
 */

/**
 * `connected` means a turn in a client's conversation can use it.
 * `unknown`: the sign-in is kept on the agent computer and it is asleep, or it
 * did not answer. Not an error and not "not connected".
 * `unavailable`: the service works only for a member (`MEMBER_ONLY_SERVICES`),
 * so no turn in a client's conversation can use it, connected or not.
 */
export type ConnectionStatus = "connected" | "not_connected" | "error" | "unknown" | "unavailable";

export type PublicConnection = {
  /** The same id `GET /specialists` uses in `connections`. */
  service: string;
  /** The service's name, to show. */
  label: string;
  /**
   * `account`: an account the agent signs in to, asked for with a connect card.
   * `tool_server`: a tool server the agent computer's owner signs in to, in
   * the web app. One service can have both (freee).
   */
  type: "account" | "tool_server";
  status: ConnectionStatus;
  /** Who it is connected as, when connected and the service says. */
  account: string | null;
};

/**
 * Services that act only for a member of the agent computer. Slack's token
 * reads the DMs of the person who connected it, so only that person's own
 * turns get it (`slackAccessAllowedFor` on the agent computer). funfo POS
 * shows a caller the stores that are theirs, so it refuses a call that names
 * nobody (`/api/runtime/funfo-pos/matrix`). Nobody is behind a client's
 * conversation, so these are never read and never say `connected`.
 */
export const MEMBER_ONLY_SERVICES: ReadonlySet<ConnectionLaneId> = new Set<ConnectionLaneId>(["slack", "funfo-pos"]);

/**
 * Where each service keeps its sign-in, in the cloud (the Mac app keeps
 * GitHub and Claude Code on the agent computer, and has no client API). `record`: with us, so it can always
 * be read. `computer`: on the agent computer, so reading it needs the agent
 * computer awake, and a read never wakes one. A new service has to be placed
 * here before it compiles.
 */
export const CONNECTION_KEPT: Record<ConnectionLaneId, "record" | "computer"> = {
  gbp: "record",
  freee: "record",
  gws: "record",
  github: "record",
  "google-ads": "record",
  "google-analytics": "record",
  linkedin: "record",
  youtube: "record",
  tiktok: "record",
  "funfo-pos": "record",
  "mf-expense": "record",
  line: "record",
  lark: "computer",
  slack: "computer",
  exa: "computer",
  x: "computer",
  facebook: "computer",
  instagram: "computer",
  "meta-ads": "computer",
  salesforce: "computer",
  aws: "computer",
  supabase: "computer",
  vercel: "computer",
  cloudflare: "computer",
  "browser-credential": "computer",
  "claude-code": "computer",
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null;
}

function joined(...parts: unknown[]): string | null {
  const present = parts.map(text).filter((part): part is string => part !== null);
  return present.length > 0 ? present.join(" · ") : null;
}

/** Services whose sign-in is a pasted key: a key has no account to name. */
const KEY_SERVICES: ReadonlySet<string> = new Set([
  "exa",
  "salesforce",
  "aws",
  "supabase",
  "vercel",
  "cloudflare",
  "browser-credential",
  "claude-code",
  "meta-ads",
]);

function accountOf(laneId: ConnectionLaneId, status: Record<string, unknown>): string | null {
  if (KEY_SERVICES.has(laneId)) return null;
  switch (laneId) {
    case "x":
      return text(status.accountHandle);
    case "facebook":
      return text(status.pageName);
    case "instagram":
      return text(status.keyHint);
    case "line":
      return joined(status.displayName, status.basicId);
    case "lark":
      return text(status.app);
    default:
      // Every sign-in service names its account here: an email, "@login",
      // "Channel · email".
      return text(status.accountEmail);
  }
}

/**
 * One service's answer for one agent, from the status its handler gave
 * (`ConnectionLaneHandler.status`). `larkAreas` are the Lark capability areas
 * the agent's specialist needs granted (`larkAuthDomainsForAgent`).
 */
export function laneConnection(
  laneId: ConnectionLaneId,
  status: Record<string, unknown> | null,
  larkAreas: readonly string[] = [],
): Pick<PublicConnection, "status" | "account"> {
  if (MEMBER_ONLY_SERVICES.has(laneId)) return { status: "unavailable", account: null };
  if (!status) return { status: "unknown", account: null };
  if (laneId === "lark") {
    // Lark reports a stage, not a status: the same "set up" the web app shows.
    const stage = typeof status.stage === "string" ? status.stage : null;
    const scopes = Array.isArray(status.userScopes)
      ? status.userScopes.filter((scope): scope is string => typeof scope === "string")
      : null;
    if (larkLaneComplete(stage, larkAreas, scopes)) return { status: "connected", account: accountOf(laneId, status) };
    return { status: stage ? "not_connected" : "unknown", account: null };
  }
  // The asker's own account, not the agent's: a client's conversation never gets it.
  if (status.source === "member") return { status: "not_connected", account: null };
  if (status.status === "active") return { status: "connected", account: accountOf(laneId, status) };
  if (status.status === "error") return { status: "error", account: null };
  // A lane that cannot say (null) is not one that says no.
  if (status.status === null || status.status === undefined) return { status: "unknown", account: null };
  return { status: "not_connected", account: null };
}

/** A tool server's sign-in, from the agent's own row (null: it has none). */
export function toolServerStatus(oauthStatus: string | null | undefined, hasRow: boolean): ConnectionStatus {
  if (!hasRow) return "not_connected";
  if (oauthStatus === "active") return "connected";
  if (oauthStatus === "error") return "error";
  return "not_connected";
}

const WORST_FIRST: readonly ConnectionStatus[] = ["error", "not_connected", "unavailable", "unknown", "connected"];

/**
 * One entry per service and type. A tool server can be several servers under
 * one id: it is connected when every one is, and otherwise says its worst.
 */
export function mergeConnections(connections: readonly PublicConnection[]): PublicConnection[] {
  const merged = new Map<string, PublicConnection>();
  for (const connection of connections) {
    const key = `${connection.type} ${connection.service}`;
    const held = merged.get(key);
    if (!held) {
      merged.set(key, { ...connection });
      continue;
    }
    const status = WORST_FIRST.indexOf(connection.status) < WORST_FIRST.indexOf(held.status) ? connection.status : held.status;
    merged.set(key, {
      ...held,
      status,
      account: status === "connected" ? (held.account ?? connection.account) : null,
    });
  }
  return [...merged.values()];
}
