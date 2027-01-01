/** What a query that failed is reported as: a typed error, and a reason to show. */
import { DataTableError, QueryError } from './errors';

/** `error` as the `error` event carries it: itself when typed, else a `QueryError` around it. */
export function asQueryError(error: unknown): DataTableError {
  if (error instanceof DataTableError) return error;
  return new QueryError(error instanceof Error ? error.message : String(error), {
    code: 'QUERY_RUNTIME',
    cause: error,
  });
}

/**
 * The first line of DuckDB's message, which says what is wrong: the lines
 * after it suggest other names and quote the SQL, which the library wrote.
 */
export function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n', 1)[0]!.trim();
}
