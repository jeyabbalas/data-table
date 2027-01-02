/**
 * Maps DuckDB column types to our simplified type system
 */

import { dataTypeOf, parseDuckDBType } from '../core/duckdbType';
import type { DataType } from '../core/types';

/**
 * Map a DuckDB type string to our simplified DataType
 *
 * Reads the type through {@link parseDuckDBType}: a scalar maps by its name
 * (`DECIMAL(10,2)` is `'decimal'`, `TIMESTAMP WITH TIME ZONE` is
 * `'timestamp'`), `JSON` and any scalar it does not know (BLOB, ENUM, …) are
 * `'string'`, and lists, arrays, structs, maps, unions and VARIANT are
 * `'nested'`.
 *
 * DuckDB type reference: https://duckdb.org/docs/sql/data_types/overview
 */
export function mapDuckDBType(duckdbType: string): DataType {
  return dataTypeOf(parseDuckDBType(duckdbType));
}
