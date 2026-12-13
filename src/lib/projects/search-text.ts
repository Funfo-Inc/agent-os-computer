/** Literal, Unicode-normalized matches, with offsets into the original text. */
export function searchTextMatches(
  text: string,
  query: string,
): { start: number; end: number }[] {
  const terms = [
    ...new Set(
      query
        .normalize("NFKC")
        .toLocaleLowerCase()
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    ),
  ];
  if (!terms.length) return [];
  let normalized = "";
  const offsets: { start: number; end: number }[] = [];
  // Graphemes keep decomposed accents and half-width kana attached to their base.
  for (const part of new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  }).segment(text)) {
    const value = part.segment.normalize("NFKC").toLocaleLowerCase();
    normalized += value;
    for (let i = 0; i < value.length; i++)
      offsets.push({
        start: part.index,
        end: part.index + part.segment.length,
      });
  }
  const matches: { start: number; end: number }[] = [];
  for (const term of terms) {
    let from = 0;
    while (from < normalized.length) {
      const index = normalized.indexOf(term, from);
      if (index < 0) break;
      matches.push({
        start: offsets[index].start,
        end: offsets[index + term.length - 1].end,
      });
      from = index + term.length;
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  return matches.reduce<typeof matches>((merged, match) => {
    const last = merged.at(-1);
    if (last && match.start < last.end)
      last.end = Math.max(last.end, match.end);
    else merged.push({ ...match });
    return merged;
  }, []);
}
