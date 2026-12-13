/**
 * Minimal line-level diff for the page-editor conflict banner: shows what an
 * agent's write changed relative to the local draft, git-style (+/−). A
 * reading aid for picking a side — not a merge tool — so line granularity and
 * a size cutoff are enough.
 */

export type DiffLine = { type: "same" | "add" | "del"; text: string };

export type DiffSegment =
  | { kind: "lines"; lines: DiffLine[] }
  | { kind: "skip"; count: number };

/** Diff `oldText` → `newText` by line. `del` lines exist only in the old
 * text, `add` lines only in the new. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split("\n");
  const b = newText.split("\n");

  // Trim the common prefix/suffix — a typical edit touches one region, and
  // this keeps the LCS table tiny.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  return [
    ...a.slice(0, start).map(same),
    ...lcsDiff(a.slice(start, endA), b.slice(start, endB)),
    ...a.slice(endA).map(same),
  ];
}

export function hasChanges(lines: DiffLine[]): boolean {
  return lines.some((line) => line.type !== "same");
}

/**
 * Collapse runs of unchanged lines that are more than `context` lines away
 * from any change into `skip` segments (git's `@@` context windows).
 */
export function collapseContext(lines: DiffLine[], context = 2): DiffSegment[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, idx) => {
    if (line.type === "same") return;
    const from = Math.max(0, idx - context);
    const to = Math.min(lines.length - 1, idx + context);
    for (let k = from; k <= to; k += 1) keep[k] = true;
  });

  const segments: DiffSegment[] = [];
  let i = 0;
  while (i < lines.length) {
    const kept = keep[i];
    let j = i;
    while (j < lines.length && keep[j] === kept) j += 1;
    segments.push(
      kept ? { kind: "lines", lines: lines.slice(i, j) } : { kind: "skip", count: j - i },
    );
    i = j;
  }
  return segments;
}

const same = (text: string): DiffLine => ({ type: "same", text });
const del = (text: string): DiffLine => ({ type: "del", text });
const add = (text: string): DiffLine => ({ type: "add", text });

function lcsDiff(a: string[], b: string[]): DiffLine[] {
  if (a.length === 0) return b.map(add);
  if (b.length === 0) return a.map(del);
  // Past this size an O(n·m) table isn't worth it for a banner — degrade to
  // "everything replaced", which is still an honest picture.
  if (a.length * b.length > 250_000) return [...a.map(del), ...b.map(add)];

  const m = a.length;
  const n = b.length;
  // dp[i][j] = LCS length of a[i..] vs b[j..]
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(same(a[i]));
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(del(a[i]));
      i += 1;
    } else {
      out.push(add(b[j]));
      j += 1;
    }
  }
  while (i < m) out.push(del(a[i++]));
  while (j < n) out.push(add(b[j++]));
  return out;
}
