import "server-only";

import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";
import { matchPerson, type NamedMember } from "@/lib/tasks/person-match";

/** How many member names an error lists before it points at `member_list`. */
const NAMES_IN_ERROR = 20;

export type PeopleLookup =
  | { ok: true; members: NamedMember[] }
  | { ok: false; status: number; error: string };

/**
 * This agent computer's members with the names `member_list` shows
 * (agent-safe: never an email address).
 */
export async function namedMembers(tenantId: string): Promise<NamedMember[]> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const ids = (data ?? []).map((row) => row.user_id as string);
  const names = await agentSafeDisplayNames(ids);
  return ids.map((userId) => ({ userId, name: names.get(userId) ?? null }));
}

/**
 * Resolve the people an agent named (names, or user ids) to members, in order,
 * deduplicated. Every name must find exactly one member: none, or several, is
 * an error the agent can act on — it says who the members are, or which ones
 * matched, so the agent asks the person rather than picking one.
 */
export async function resolvePeople(tenantId: string, queries: readonly string[]): Promise<PeopleLookup> {
  let members: NamedMember[];
  try {
    members = await namedMembers(tenantId);
  } catch (err) {
    return { ok: false, status: 500, error: (err as Error).message };
  }

  const found: NamedMember[] = [];
  for (const query of queries) {
    const match = matchPerson(query, members);
    if (match.ok) {
      if (!found.some((m) => m.userId === match.member.userId)) found.push(match.member);
      continue;
    }
    if (match.reason === "several") {
      const names = match.candidates.map((m) => m.name ?? m.userId).join(", ");
      return {
        ok: false,
        status: 409,
        error: `"${query}" matches several members: ${names}. Ask the person you are helping which one they mean; if two share a name, pass that member's user_id from member_list.`,
      };
    }
    const listed = members
      .map((m) => m.name)
      .filter((name): name is string => !!name)
      .slice(0, NAMES_IN_ERROR);
    const more = members.length > listed.length ? ", …" : "";
    return {
      ok: false,
      status: 404,
      error: `no member of this agent computer matches "${query}". Members: ${listed.join(", ")}${more}. Tasks go to members only; check the name with the person you are helping, or use member_list.`,
    };
  }
  return { ok: true, members: found };
}
