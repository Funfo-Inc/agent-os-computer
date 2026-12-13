/** Read bounded metadata pages without silently accepting PostgREST's row cap.
 * Callers must scope by tenant and order by a unique key. */
export async function readUsagePages<T>(
  readPage: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
  pageSize = 500,
  maxRows = 20_000,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from <= maxRows; from += pageSize) {
    const result = await readPage(from, from + pageSize - 1);
    if (result.error) throw new Error(result.error.message);
    if (!result.data) throw new Error("Usage query returned no result");
    rows.push(...result.data);
    if (rows.length > maxRows) throw new Error("Usage exceeds the query limit");
    if (result.data.length < pageSize) return rows;
  }
  throw new Error("Usage exceeds the query limit");
}
