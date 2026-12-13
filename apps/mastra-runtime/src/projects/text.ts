/**
 * Text normalization + segmentation for the Projects search index.
 *
 * The keyword lane (docs/architecture/projects.md §6.2) is:
 *
 *   NFKC + ASCII-lowercase → Intl.Segmenter (word granularity) → space-joined
 *   tokens → FTS5 `unicode61` → bm25().
 *
 * The SAME normalization + segmentation MUST run at index time and query time,
 * or Japanese recall silently collapses — a 全角 query never lines up with a
 * 半角 document, and a 1–2 character CJK term (税, 顧客, 売上) never matches the
 * tokenizer's boundaries. Keeping both steps in one module is the cheapest way
 * to guarantee that symmetry, so every caller (indexer and `project_search`)
 * goes through here.
 */

// One shared segmenter. `Intl.Segmenter` is a Unicode word breaker, not a
// Japanese-only one, so an explicit "ja" locale still segments mixed JA/EN text
// correctly and we never branch on a document's language.
const WORD_SEGMENTER = new Intl.Segmenter("ja", { granularity: "word" });

/**
 * NFKC (collapses 全角/半角 and other width/compatibility variants, e.g.
 * `ＡＢＣ` → `ABC`, `１０％` → `10%`) followed by ASCII lowercase. Applied
 * identically at index and query time — the cheapest Japanese-recall win and
 * the easiest to forget.
 */
export function normalizeForIndex(input: string): string {
  return input.normalize("NFKC").toLowerCase();
}

/**
 * Segment normalized text into search tokens. Only word-like segments are kept
 * — whitespace and standalone punctuation are dropped — so the FTS5 `unicode61`
 * tokenizer receives clean units. `Intl.Segmenter` keeps 1–2 character CJK
 * terms as their own tokens, which is exactly what the built-in BM25 / raw
 * trigram lanes miss.
 */
export function segmentTokens(input: string): string[] {
  const normalized = normalizeForIndex(input);
  const tokens: string[] = [];
  for (const part of WORD_SEGMENTER.segment(normalized)) {
    if (!part.isWordLike) continue;
    const trimmed = part.segment.trim();
    if (trimmed) tokens.push(trimmed);
  }
  return tokens;
}

/**
 * Space-joined token string, ready to store in an FTS5 column. Returns an empty
 * string when there is nothing indexable.
 */
export function tokenize(input: string): string {
  return segmentTokens(input).join(" ");
}

/**
 * Build an FTS5 MATCH expression from a raw query: segment it the same way the
 * index was built, then OR the tokens together. Each token is wrapped in double
 * quotes so FTS5 treats it as a string literal — otherwise a token containing
 * `-`, `.`, `@`, or an FTS keyword (`AND`/`OR`/`NOT`/`NEAR`) would be parsed as
 * query syntax instead of a term.
 *
 * OR (not AND) is deliberate: the consumer is an agent that reranks snippets
 * downstream, so the lexical lane optimizes recall over precision (§6.4).
 * Returns `null` when the query has no indexable tokens (caller should skip the
 * lexical lane rather than issue an invalid empty MATCH).
 */
export function buildMatchExpression(query: string): string | null {
  const tokens = segmentTokens(query);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"`).join(" OR ");
}
