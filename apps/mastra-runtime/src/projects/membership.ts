/**
 * Runtime-side mirror of Project membership (docs/architecture/projects.md §5).
 *
 * Supabase `project_members` is authoritative; the control plane pushes a
 * membership snapshot to the runtime on every change and on boot. Agent tool
 * calls consult THIS local mirror to scope every search/read/query to the
 * caller's member Projects — and **fail closed**: a missing table, a missing
 * row, or a read error yields no access rather than leaking another Project's
 * content. (UI traffic never consults the mirror; the control-plane proxy
 * enforces membership before it ever reaches the runtime.)
 *
 * The push (control plane → `setAgentMembership`) is a later slice; this module
 * is the runtime contract it fills, plus the read path the tools already use.
 */

import type { Client, InStatement } from "@libsql/client";

export type ProjectRole = "viewer" | "contributor" | "owner";

export type MembershipEntry = {
  projectId: string;
  role: ProjectRole;
};

const MEMBERSHIP_SCHEMA = `CREATE TABLE IF NOT EXISTS project_membership_mirror (
   project_id TEXT NOT NULL,
   agent_slug TEXT NOT NULL,
   role       TEXT NOT NULL,   -- 'viewer' | 'contributor' | 'owner'
   synced_at  TEXT,
   PRIMARY KEY (project_id, agent_slug)
 )`;

/** Roles that may create/edit content (§5). Read tools accept any role. */
const WRITE_ROLES = new Set<ProjectRole>(["contributor", "owner"]);

export async function ensureMembershipSchema(db: Client): Promise<void> {
  await db.execute(MEMBERSHIP_SCHEMA);
}

/** Membership rows for one agent, or `[]` on any error (fail closed). */
export async function membershipForAgent(
  db: Client,
  agentSlug: string,
): Promise<MembershipEntry[]> {
  try {
    const result = await db.execute({
      sql: `SELECT project_id, role FROM project_membership_mirror WHERE agent_slug = ?`,
      args: [agentSlug],
    });
    return result.rows.map((row) => ({
      projectId: String(row.project_id),
      role: normalizeRole(row.role),
    }));
  } catch {
    // Table missing / not yet synced → deny by returning no memberships.
    return [];
  }
}

/** Project ids an agent may read, or `[]` (deny) on any error. */
export async function memberProjectIds(db: Client, agentSlug: string): Promise<string[]> {
  const rows = await membershipForAgent(db, agentSlug);
  return rows.map((r) => r.projectId);
}

/** Whether an agent may write (contributor+) to a Project. Fail closed. */
export async function canWriteProject(
  db: Client,
  agentSlug: string,
  projectId: string,
): Promise<boolean> {
  const rows = await membershipForAgent(db, agentSlug);
  const entry = rows.find((r) => r.projectId === projectId);
  return entry ? WRITE_ROLES.has(entry.role) : false;
}

/**
 * Replace the full membership snapshot for one agent. This is what the
 * control-plane push calls (and what tests use to seed the mirror). Replacing
 * the whole set — not merging — keeps the mirror an exact reflection of
 * Supabase, so a removed membership actually disappears.
 */
export async function setAgentMembership(
  db: Client,
  agentSlug: string,
  entries: MembershipEntry[],
  syncedAt: string = new Date().toISOString(),
): Promise<void> {
  await ensureMembershipSchema(db);
  const statements: InStatement[] = [
    { sql: `DELETE FROM project_membership_mirror WHERE agent_slug = ?`, args: [agentSlug] },
  ];
  for (const entry of entries) {
    statements.push({
      sql: `INSERT INTO project_membership_mirror (project_id, agent_slug, role, synced_at)
            VALUES (?, ?, ?, ?)`,
      args: [entry.projectId, agentSlug, entry.role, syncedAt],
    });
  }
  await db.batch(statements, "write");
}

function normalizeRole(value: unknown): ProjectRole {
  return value === "owner" || value === "contributor" ? value : "viewer";
}
