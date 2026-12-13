/**
 * Which `/` commands the composer's caret menu lists for a query, in order.
 * Pure (no React) so the tests can call it.
 */

type FilterableCommand = {
  id: string;
  description: string;
  source?: string;
  atStartOnly?: boolean;
};

/**
 * Agent OS's own commands first, in their usual order. Then commands from
 * elsewhere (Claude Code's), offered only where they can be: those that work
 * only at the start of a message need `atStart`. They can number in the
 * hundreds with long descriptions, so a name that starts with the query comes
 * first, then a name that holds it, then a description that does.
 */
export function slashMenuCommands<T extends FilterableCommand>(
  commands: readonly T[],
  query: string,
  atStart: boolean,
): T[] {
  const needle = query.toLowerCase();
  const own: T[] = [];
  const ranked: Array<{ command: T; rank: number }> = [];
  for (const command of commands) {
    if (command.atStartOnly && !atStart) continue;
    const name = command.id.toLowerCase();
    if (!command.source) {
      if (`${name} ${command.description.toLowerCase()}`.includes(needle)) own.push(command);
      continue;
    }
    const rank = name.startsWith(needle)
      ? 0
      : name.includes(needle)
        ? 1
        : command.description.toLowerCase().includes(needle)
          ? 2
          : -1;
    if (rank >= 0) ranked.push({ command, rank });
  }
  // A stable sort keeps the source's own order within each rank.
  ranked.sort((a, b) => a.rank - b.rank);
  return [...own, ...ranked.map((entry) => entry.command)];
}
