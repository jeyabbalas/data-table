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

/** What the name of every copy {@link heldBackCopyNames} names starts with. */
const HELD_BACK_COPY = '__dt_held_back_';

/**
 * The two names that the copy of `tableName`'s session, made when its data
 * has changed, is stored under in turn: a new copy lands beside the one it
 * replaces, which goes once the session names the new one.
 */
export function heldBackCopyNames(tableName: string): [string, string] {
  return [`${HELD_BACK_COPY}1_${tableName}`, `${HELD_BACK_COPY}2_${tableName}`];
}

/** Whether `name` is one that {@link heldBackCopyNames} makes, and no table's. */
export function isHeldBackCopyName(name: string): boolean {
  return name.startsWith(HELD_BACK_COPY);
}
