/**
 * Table names as DuckDB tells them apart.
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
