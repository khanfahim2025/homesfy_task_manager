import { AppError } from './errors';

/**
 * D1 occasionally fails a query for reasons that clear up on their own: the
 * database is briefly overloaded, a connection drops, or the instance restarts.
 */
const TRANSIENT =
  /D1_ERROR|overloaded|Network connection lost|internal error|reset because its code was updated|exceeded timeout|SQLITE_BUSY|database is locked|try again|retry/i;

export function isTransientD1Error(err: unknown): boolean {
  if (err instanceof AppError) return false;
  const message = err instanceof Error ? `${err.name} ${err.message} ${String(err.cause ?? '')}` : String(err);
  return TRANSIENT.test(message);
}

/**
 * Runs `fn` again after a short pause if it fails with a temporary D1 error.
 * Only for reads: running a write twice could apply it twice.
 */
export async function withD1Retry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || !isTransientD1Error(err)) throw err;
      console.warn(`D1 read failed (attempt ${attempt}), retrying:`, err);
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt + Math.random() * 150));
    }
  }
}
