import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * The people assigned to each ticket, in assignment order: the
 * `task_ticket_assignees` rows plus the primary `assignee_user_id` column
 * (rows written before multi-assignees carry only the column).
 */
export async function peopleOnTickets(
  admin: SupabaseAdmin,
  tenantId: string,
  tickets: readonly { id: string; assignee_user_id?: string | null }[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const ticket of tickets) {
    out.set(ticket.id, ticket.assignee_user_id ? [ticket.assignee_user_id] : []);
  }
  // The ids travel in the query string: a few at a time keeps it short.
  const ids = tickets.map((ticket) => ticket.id);
  for (let start = 0; start < ids.length; start += IDS_PER_QUERY) {
    const { data, error } = await admin
      .from("task_ticket_assignees")
      .select("ticket_id, user_id")
      .eq("tenant_id", tenantId)
      .eq("assignee_type", "user")
      .in("ticket_id", ids.slice(start, start + IDS_PER_QUERY));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const list = out.get(row.ticket_id as string);
      const userId = row.user_id as string | null;
      if (list && userId && !list.includes(userId)) list.push(userId);
    }
  }
  return out;
}

const IDS_PER_QUERY = 100;
