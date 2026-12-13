/**
 * Find the member an agent means by a name (`task_assign`'s `person`,
 * docs/tasks.md "Tasks for people").
 *
 * An agent hears "give this to Aya" and knows nobody's user id, so the
 * control plane takes the name and matches it against this agent computer's
 * members — the same agent-safe names `member_list` shows (never an email
 * address). A user id still works, for the case where two members share a
 * name and the agent has looked them up.
 *
 * Matching goes from strict to loose and stops at the first tier that finds
 * anyone: the whole name; the whole name ignoring spaces ("hanamori" for "Hana
 * Mori", 田中太郎 for 田中 太郎); then one word of the name, or a part of it
 * ("Aya" for "Aya Sato", 田中 for 田中 太郎). One member is a match; several
 * is a question for the person, never a guess.
 *
 * Pure, so the tiers are tested without a database (person-match.test.ts).
 */

export type NamedMember = { userId: string; name: string | null };

export type PersonMatch =
  | { ok: true; member: NamedMember }
  | { ok: false; reason: "none" }
  | { ok: false; reason: "several"; candidates: NamedMember[] };

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Full-width forms folded, a leading `@` dropped, spaces collapsed, lower case. */
export function normalizePersonName(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const compact = (value: string) => value.replace(/ /g, "");

export function matchPerson(query: string, members: readonly NamedMember[]): PersonMatch {
  const raw = query.trim();
  if (USER_ID.test(raw)) {
    const member = members.find((m) => m.userId.toLowerCase() === raw.toLowerCase());
    return member ? { ok: true, member } : { ok: false, reason: "none" };
  }

  const wanted = normalizePersonName(raw);
  if (!wanted) return { ok: false, reason: "none" };

  const named = members
    .filter((m): m is NamedMember & { name: string } => typeof m.name === "string" && m.name.trim().length > 0)
    .map((m) => ({ member: m as NamedMember, name: normalizePersonName(m.name) }));

  const tiers: ((name: string) => boolean)[] = [
    (name) => name === wanted,
    (name) => compact(name) === compact(wanted),
    (name) =>
      name.split(" ").includes(wanted) ||
      name.includes(wanted) ||
      (compact(wanted).length > 0 && compact(name).includes(compact(wanted))),
  ];
  for (const tier of tiers) {
    const found = named.filter((entry) => tier(entry.name)).map((entry) => entry.member);
    if (found.length === 1) return { ok: true, member: found[0]! };
    if (found.length > 1) return { ok: false, reason: "several", candidates: found };
  }
  return { ok: false, reason: "none" };
}
