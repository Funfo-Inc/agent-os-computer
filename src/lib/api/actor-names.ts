/**
 * Match the person ids stored on Project content to agent computer members.
 *
 * Page versions and Table rows record a person as the id the control plane
 * handed the agent computer when they saved: their email, or their user id
 * when the session had no email (`resolveProjectAccess`). The runtime's
 * `project_history` tool asks for display names for those ids
 * (`/api/runtime/members/names`) so it never has to show an address.
 *
 * Only current members match: an id that matches nobody is left out, and the
 * caller falls back to the address's local part.
 */

export type NamedMember = { userId: string; email: string | null; name: string | null };

export function namesForActors(
  members: readonly NamedMember[],
  actors: readonly string[],
): Map<string, string> {
  const byId = new Map<string, string>();
  const byEmail = new Map<string, string>();
  for (const member of members) {
    if (!member.name) continue;
    byId.set(member.userId, member.name);
    if (member.email) byEmail.set(member.email.toLowerCase(), member.name);
  }
  const names = new Map<string, string>();
  for (const actor of actors) {
    const name = byId.get(actor) ?? byEmail.get(actor.toLowerCase());
    if (name) names.set(actor, name);
  }
  return names;
}
