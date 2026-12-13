/**
 * The org chart's reading of `GET /api/member-presence`, kept pure so the
 * "never falsely offline" rules can be tested without React.
 */

export type MemberPresenceSnapshot =
  | { enabled: false }
  | { enabled: true; members: Array<{ userId: string; online: boolean }> };

/**
 * `online` / `offline` come only from a fresh, successful read. `unknown` is
 * "an eligible person whose status we can't vouch for right now" — loading, a
 * failed or paused request, lost connectivity, a stale snapshot. It renders no
 * dot, only an accessible "Status unavailable".
 */
export type MemberPresenceStatus = "online" | "offline" | "unknown";

export type MemberPresenceView =
  /** Feature off, ineligible viewer, or blocked by auth: no presence UI at all. */
  | { kind: "off" }
  | { kind: "unknown" }
  | { kind: "ready"; byUserId: ReadonlyMap<string, boolean> };

/** Validate the wire shape; anything malformed throws so it reads as unknown. */
export function parseMemberPresenceSnapshot(value: unknown): MemberPresenceSnapshot {
  if (!value || typeof value !== "object") throw new Error("malformed presence snapshot");
  const body = value as { enabled?: unknown; members?: unknown };
  if (body.enabled === false) return { enabled: false };
  if (body.enabled !== true || !Array.isArray(body.members)) {
    throw new Error("malformed presence snapshot");
  }
  const members = body.members.map((row) => {
    const r = row as { userId?: unknown; online?: unknown } | null;
    if (typeof r?.userId !== "string" || typeof r.online !== "boolean") {
      throw new Error("malformed presence snapshot");
    }
    return { userId: r.userId, online: r.online };
  });
  return { enabled: true, members };
}

export function resolveMemberPresenceView({
  active,
  blocked,
  snapshot,
  fresh,
  failing,
  offline,
}: {
  /** The shell enabled presence for this scope. */
  active: boolean;
  /** The last read was refused (auth / scope): stop showing anything. */
  blocked: boolean;
  snapshot: MemberPresenceSnapshot | undefined;
  /** The snapshot was read successfully within the freshness window. */
  fresh: boolean;
  /** The current read is failing or retrying. */
  failing: boolean;
  /** The browser is offline, or the query is paused waiting for network. */
  offline: boolean;
}): MemberPresenceView {
  if (!active || blocked) return { kind: "off" };
  if (snapshot?.enabled === false) return { kind: "off" };
  if (!snapshot || !fresh || failing || offline) return { kind: "unknown" };
  return {
    kind: "ready",
    byUserId: new Map(snapshot.members.map((m) => [m.userId, m.online])),
  };
}

/**
 * One lane's status, or `null` for "render nothing at all" — the synthetic
 * Unassigned lane, a disabled feature, or a member the snapshot doesn't list
 * (an embed/anonymous account, or someone whose membership just changed:
 * unknown eligibility is never inferred to be offline).
 */
export function memberPresenceStatus(
  view: MemberPresenceView,
  userId: string | null,
): MemberPresenceStatus | null {
  if (!userId || view.kind === "off") return null;
  if (view.kind === "unknown") return "unknown";
  const online = view.byUserId.get(userId);
  if (online === undefined) return null;
  return online ? "online" : "offline";
}

/**
 * Members the previous snapshot listed and the current one doesn't — their
 * membership (or eligibility) changed, so the roster the chart draws from is
 * out of date. Only a DROP counts: ids that were never listed (embed viewers
 * on the roster) must not trigger a roster refetch every poll.
 */
export function departedMemberIds(
  previous: ReadonlySet<string>,
  current: ReadonlySet<string>,
): string[] {
  return [...previous].filter((id) => !current.has(id));
}
