/**
 * Filtering for the agent computer switcher's search box.
 *
 * The box only appears once someone belongs to enough agent computers that
 * the list stops fitting at a glance; below that it would be clutter on a
 * menu most people open to see one or two names.
 */
export const SWITCHER_SEARCH_MIN_COUNT = 6;

// NFKC folds full-width Latin and digits (what a Japanese IME types by
// default) onto ASCII, so "ａｂｃ" finds abc-group.
function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

/** Every whitespace-separated term must appear in the name or the slug, in
 * any order, so "luna hq" finds "Luna Agent HQ". */
export function filterWorkspaces<T extends { name: string; slug: string }>(
  workspaces: readonly T[],
  query: string,
): T[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...workspaces];
  return workspaces.filter((workspace) => {
    const haystack = `${normalize(workspace.name)} ${normalize(workspace.slug)}`;
    return terms.every((term) => haystack.includes(term));
  });
}
