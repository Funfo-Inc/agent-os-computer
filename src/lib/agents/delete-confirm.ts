/**
 * The text a person types to confirm deleting an agent: its name, or its
 * handle when the name is blank (a name is required, but a stray empty one must
 * not make the agent undeletable).
 */
export function agentDeleteConfirmText(agent: { name: string; handle: string }): string {
  return agent.name.trim() || agent.handle;
}

/**
 * Does `typed` match the confirmation text? Compared after NFKC and trimming,
 * so an IME's full-width letters or a stray space don't block a deliberate
 * delete, while any other name still does.
 */
export function agentDeleteConfirmMatches(typed: string, expected: string): boolean {
  const normalize = (value: string) => value.normalize("NFKC").trim();
  const target = normalize(expected);
  return target.length > 0 && normalize(typed) === target;
}
