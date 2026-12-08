/**
 * Local measuring aid only: counts D1 rows read and written per request.
 *
 * Turned on with the DEBUG_D1_STATS=1 var (pass `--var DEBUG_D1_STATS:1` to
 * `wrangler dev`). Never set it in production: Prisma reads through `raw()`,
 * which reports no stats, so each such query is run a second time just to
 * count it.
 */
export interface D1Stats {
  queries: number;
  rowsRead: number;
  rowsWritten: number;
}

function add(stats: D1Stats, meta: { rows_read?: number; rows_written?: number } | undefined): void {
  stats.queries += 1;
  stats.rowsRead += meta?.rows_read ?? 0;
  stats.rowsWritten += meta?.rows_written ?? 0;
}

/** Wrapped statement → real one, so batch() gets what D1 expects. */
const unwrapped = new WeakMap<object, D1PreparedStatement>();

function wrapStatement(stmt: D1PreparedStatement, sql: string, stats: D1Stats): D1PreparedStatement {
  const readOnly = /^\s*(select|with)\b/i.test(sql);
  const proxy = new Proxy(stmt, {
    get(target, prop) {
      if (prop === 'bind') {
        return (...values: unknown[]) => wrapStatement(target.bind(...values), sql, stats);
      }
      if (prop === 'all' || prop === 'run') {
        return async () => {
          const result = await target[prop]();
          add(stats, result.meta);
          return result;
        };
      }
      if (prop === 'first') {
        return async (column?: string) => {
          const result = await target.all();
          add(stats, result.meta);
          const row = (result.results[0] ?? null) as Record<string, unknown> | null;
          return column && row ? row[column] : row;
        };
      }
      if (prop === 'raw') {
        return async (options?: { columnNames?: boolean }) => {
          const rows = await target.raw(options as { columnNames: true });
          // Same statement again, just for its meta; never for writes
          // (INSERT … RETURNING also comes through raw()).
          const counted = readOnly ? await target.all().catch(() => undefined) : undefined;
          add(stats, counted?.meta);
          return rows;
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  unwrapped.set(proxy, stmt);
  return proxy;
}

/** A D1 binding that adds every query's rows read/written to `stats`. */
export function countingD1(d1: D1Database, stats: D1Stats): D1Database {
  return new Proxy(d1, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql: string) => wrapStatement(target.prepare(sql), sql, stats);
      }
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          const results = await target.batch(statements.map((st) => unwrapped.get(st) ?? st));
          for (const r of results) add(stats, r.meta);
          return results;
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
