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
