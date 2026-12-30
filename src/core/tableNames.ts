/**
 * Table names as DuckDB tells them apart, and the ones made up for a table
 * loaded without one.
 *
 * DuckDB finds a table ignoring the case of its name's ASCII letters, quoted
 * or not, as it binds a column: `CREATE OR REPLACE TABLE "orders"` replaces
 * `Orders`, and `DROP TABLE "Orders"` drops `orders`.
 */

import { columnNameKey } from './columnNames';

/**
 * Whether DuckDB takes `a` and `b` for one table. A missing name is no
 * table's.
 *
 * @example
 * ```ts
 * sameTableName('Orders', 'orders'); // true
 * sameTableName('É', 'é'); // false
 * sameTableName(null, null); // false
 * ```
 */
export function sameTableName(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && b != null && columnNameKey(a) === columnNameKey(b);
}

/** How many names {@link generateTableName} has made up. */
let generated = 0;

/** A name for a table loaded without one: `table_1_1767052800000`. */
export function generateTableName(kind: 'table' | 'json_table' | 'parquet_table'): string {
  return `${kind}_${++generated}_${Date.now()}`;
}

/**
 * Whether `name` is one {@link generateTableName} makes, of this version or
 * an earlier one: a count and a time in milliseconds, new at each load, so a
 * session saved under it is one that no later load asks for. The thirteen
 * digits of the time keep names such as `table_1_2` an app's own.
 */
export function isGeneratedTableName(name: string): boolean {
  return /^(?:json_|parquet_)?table_\d+_\d{13}$/.test(name);
}
