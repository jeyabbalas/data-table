import type { WorkerBridge } from '../data/WorkerBridge';

/**
 * Read what a built-in header chart draws. It is read from the table alone,
 * so the result is kept until something changes the table, half an hour at
 * most: a column that scrolls back into view finds it there.
 */
export function chartQuery<T>(bridge: Pick<WorkerBridge, 'query'>, sql: string): Promise<T[]> {
  return bridge.query<T>(sql, undefined, { own: true });
}
