/**
 * Cloudflare D1 allows at most 100 bound parameters per query. When Prisma loads
 * relations (`include`), it sends one parameter per parent row
 * (`WHERE task_id IN (?, ?, ...)`), so any findMany with an include fails once it
 * returns more than ~100 rows. Fetch such lists in pages that stay well under the limit.
 *
 * `fetchPage` must use a stable, unique order (end the orderBy with `id`) so pages
 * never overlap or skip rows.
 */
export const D1_SAFE_PAGE_SIZE = 50;

export async function findAllInBatches<T>(
  fetchPage: (page: { skip: number; take: number }) => Promise<T[]>,
  pageSize = D1_SAFE_PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let skip = 0; ; skip += pageSize) {
    const page = await fetchPage({ skip, take: pageSize });
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

/**
 * Loads rows for a list of ids (already in the order wanted) in chunks small
 * enough for D1, and returns them in that same order. Use it after one cheap
 * `select: { id: true }` query instead of paging with skip/take, which re-scans
 * and re-sorts the table for every page.
 */
export async function loadInChunks<T extends { id: string }>(
  ids: string[],
  load: (chunk: string[]) => Promise<T[]>,
  chunkSize = D1_SAFE_PAGE_SIZE,
): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) chunks.push(ids.slice(i, i + chunkSize));
  const byId = new Map<string, T>();
  for (const chunk of chunks) {
    for (const row of await load(chunk)) byId.set(row.id, row);
  }
  return ids.flatMap((id) => byId.get(id) ?? []);
}
