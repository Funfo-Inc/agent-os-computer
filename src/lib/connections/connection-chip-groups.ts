/**
 * How the composer's connection chips group (`connection-chips.tsx`). Pure,
 * so the rules are tested without React.
 *
 * Connected connections always fold into ONE quiet pill (stacked logos; tap
 * or hover lists each product and account), however many there are: the row
 * wraps, so a pill per connection grew the composer, and phones can't hover
 * to tell two Google logos apart. Connections that need action stay visible:
 * one renders as its own "Connect …" chip (one click, says exactly what is
 * missing); two or more fold into one amber "Connect N accounts" pill whose
 * list has a Connect button per row. A connected row the viewer manages has
 * a Disconnect button, behind a confirmation (`laneChipCanDisconnect`).
 */

export type ChipEntryState = "done" | "pending" | "error";

/** Connected entries vs entries that need a connect/reconnect, order kept. */
export function splitChipEntries<T extends { state: ChipEntryState }>(
  entries: readonly T[],
): { connected: T[]; needing: T[] } {
  const connected: T[] = [];
  const needing: T[] = [];
  for (const entry of entries) (entry.state === "done" ? connected : needing).push(entry);
  return { connected, needing };
}

/**
 * How the entries that need action render: nothing, one chip, one group, or
 * — when the viewer can connect none of them (someone else's agent) — one
 * "ask the owner" note, since a "Connect N accounts" pill would promise an
 * action they don't have.
 */
export function needsLayout(
  needing: readonly { canManage: boolean }[],
): "none" | "chip" | "group" | "blocked" {
  if (needing.length === 0) return "none";
  if (!needing.some((entry) => entry.canManage)) return "blocked";
  return needing.length === 1 ? "chip" : "group";
}

/** Logos a pill shows before collapsing the rest into "+N". */
export const STACK_MAX = 3;

/**
 * The logos a pill stacks, plus how many it leaves out. A pill never shows
 * "+1": when exactly one would be hidden, its logo takes the counter's place.
 */
export function stackMarks<T>(entries: readonly T[], max = STACK_MAX): { shown: T[]; extra: number } {
  if (entries.length <= max + 1) return { shown: [...entries], extra: 0 };
  return { shown: entries.slice(0, max), extra: entries.length - max };
}

/**
 * Lanes whose chip has no Disconnect: their own card does it, because a
 * one-click "Disconnect" there would say too little. LINE's connection IS the
 * agent's LINE channel (disconnecting takes the agent off the Official Account
 * customers write to), and Lark's Disconnect removes one layer of two (the
 * person's sign-in first, then the app), which its card names.
 */
const CARD_ONLY_DISCONNECT: ReadonlySet<string> = new Set(["line", "lark"]);

/**
 * Does a connected lane's row in the chip list offer Disconnect? Only to a
 * viewer who manages the connection, and not while the agent runs on the
 * agent computer's shared key (`source: "workspace"`): the agent then has
 * nothing of its own to disconnect.
 */
export function laneChipCanDisconnect(
  laneId: string,
  status: { canManage?: boolean; source?: string | null } | null,
): boolean {
  if (!status || status.canManage === false) return false;
  if (CARD_ONLY_DISCONNECT.has(laneId)) return false;
  return status.source !== "workspace";
}
