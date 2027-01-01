/**
 * Telling whether a table's data is the data a session was saved with.
 *
 * A session is found by its table's name, and a vector column's values and
 * the annotations of rows and cells go by row number. Data loaded again
 * under the name can hold other rows by then.
 */

import { columnNameKey } from '../core/columnNames';
import { ROWID_COLUMN, type ColumnSchema } from '../core/types';
import type { WorkerBridge } from '../data/WorkerBridge';
import { quoteIdentifier } from '../filters/FilterSQL';
import type { DataFingerprint } from './types';

/** A base table as it was loaded, without the derived columns. */
export interface LoadedData {
  tableName: string;
  rows: number;
  schema: readonly ColumnSchema[];
}

/**
 * How data compares with what a fingerprint was made of:
 *
 * - `'same'`: it has every column and every row the other had, in the same
 *   places. It can have more of both: rows after them, and other columns.
 * - `'changed'`: it has not.
 * - `'unknown'`: there is no fingerprint to compare, or none that this
 *   DuckDB version made.
 */
export type DataMatch = 'same' | 'changed' | 'unknown';

/**
 * Hash every value of `columns` with its row number, over the first `rows`
 * rows, or all.
 *
 * Hashed twice, as DuckDB's `hash(a, b)` is `f(hash(a)) ^ hash(b)`: the
 * XOR of the rows would not see two values of the last column change places.
 */
function hashOf(columns: readonly string[], rows?: number): string {
  const values = `hash(hash(${[ROWID_COLUMN, ...columns].map(quoteIdentifier).join(', ')}))`;
  const where =
    rows === undefined ? '' : ` FILTER (WHERE ${quoteIdentifier(ROWID_COLUMN)} < ${rows})`;
  // NULL for no row at all.
  return `COALESCE(CAST(bit_xor(${values})${where} AS VARCHAR), '')`;
}

/** `value` if it is a fingerprint: a store of the app's own can hand back anything. */
function readable(value: DataFingerprint | undefined): DataFingerprint | undefined {
  const valid =
    typeof value?.duckdb === 'string' &&
    Number.isSafeInteger(value.rows) &&
    typeof value.hash === 'string' &&
    Array.isArray(value.columns);
  return valid ? value : undefined;
}

/**
 * The columns of `data` that `saved` has, as `data` names them, or `null`
 * when `data` lacks one, has it with another type, or has fewer rows.
 */
function columnsOf(saved: DataFingerprint, data: LoadedData): string[] | null {
  if (data.rows < saved.rows) return null;
  const columns = new Map(data.schema.map((column) => [columnNameKey(column.name), column]));
  const names: string[] = [];
  for (const { name, type } of saved.columns) {
    const column = columns.get(columnNameKey(name));
    if (column?.originalType !== type) return null;
    if (column.name !== ROWID_COLUMN) names.push(column.name);
  }
  return names;
}

/**
 * The fingerprint of `data`, and how `data` compares with each of `stored`,
 * told by one scan of it. Rejects when DuckDB gives none.
 *
 * Ahead of the charts' queries still in line: a load waits for it.
 */
export async function fingerprintData(
  bridge: WorkerBridge,
  data: LoadedData,
  stored: readonly (DataFingerprint | undefined)[] = [],
): Promise<{ fingerprint: DataFingerprint; matches: DataMatch[] }> {
  const saved = stored.map(readable);
  const all = data.schema.map((column) => column.name).filter((name) => name !== ROWID_COLUMN);
  const hashes = [hashOf(all)];
  /** The place in `hashes` of the one to compare with each, or -1 for data that lacks a part. */
  const asked = saved.map((fingerprint) => {
    const columns = fingerprint === undefined ? null : columnsOf(fingerprint, data);
    if (fingerprint === undefined || columns === null) return -1;
    const hash = hashOf(columns, fingerprint.rows < data.rows ? fingerprint.rows : undefined);
    if (!hashes.includes(hash)) hashes.push(hash);
    return hashes.indexOf(hash);
  });

  const [row] = await bridge.query<Record<string, unknown>>(
    `SELECT version() AS version, ${hashes.map((hash, i) => `${hash} AS h${i}`).join(', ')} ` +
      `FROM ${quoteIdentifier(data.tableName)}`,
    undefined,
    { cache: false, priority: 'elevated' },
  );
  const { version, h0 } = row ?? {};
  if (typeof version !== 'string' || typeof h0 !== 'string') {
    throw new Error(`No fingerprint of "${data.tableName}"`);
  }
  return {
    fingerprint: {
      duckdb: version,
      rows: data.rows,
      columns: data.schema.map(({ name, originalType }) => ({ name, type: originalType })),
      hash: h0,
    },
    matches: saved.map((fingerprint, i): DataMatch => {
      if (fingerprint?.duckdb !== version) return 'unknown';
      return row?.[`h${asked[i]!}`] === fingerprint.hash ? 'same' : 'changed';
    }),
  };
}
