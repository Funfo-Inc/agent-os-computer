type AccessMember = { userId: string; role?: string };

export function hasImplicitAgentAccess(member: AccessMember, visibility: string): boolean {
  return visibility === "public" ||
    (visibility === "admins" && (member.role === "owner" || member.role === "admin"));
}

/** Use the same unique roster for the displayed rows and their count. */
export function agentAccessPeople<T extends AccessMember>(
  members: readonly T[],
  ownerUserId: string | null,
  grantedIds: ReadonlySet<string>,
  visibility: string,
): T[] {
  return [...new Map(members.map((member) => [member.userId, member])).values()]
    .filter((member) => member.userId === ownerUserId || grantedIds.has(member.userId) || hasImplicitAgentAccess(member, visibility))
    .sort((a, b) => Number(b.userId === ownerUserId) - Number(a.userId === ownerUserId));
}

export function agentMemberPermission(
  member: AccessMember,
  ownerUserId: string | null,
  grantRoles: ReadonlyMap<string, string>,
  visibility: string,
): "owner" | "editor" | "runner" {
  if (member.userId === ownerUserId) return "owner";
  if (grantRoles.get(member.userId) === "editor" ||
      (visibility !== "private" && (member.role === "owner" || member.role === "admin"))) return "editor";
  return "runner";
}
