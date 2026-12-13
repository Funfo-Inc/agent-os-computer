/** Pure conversation rules shared by the Feed UI and its regression tests. */
export function isNearLatest(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
): boolean {
  return scrollHeight - scrollTop - clientHeight <= 80;
}

export function feedDraftKey(
  workspace: string,
  user: string | null,
  group: string,
  thread?: string | null,
): string | null {
  return user
    ? `agent-os:feed-draft:${workspace}:${user}:${group}:${thread ?? "group"}`
    : null;
}

export function isPersistedMessage(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id,
  );
}

export function literalSearchPattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, "\\$&")}%`;
}
