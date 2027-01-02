/**
 * Column values
 *
 * Reads the values of a column, or of one cell, out of DuckDB exactly: what
 * `actions.getColumnValues` and `actions.getCellValue` return. Nothing here
 * changes the table's state.
 */

import { fetchCellJson, readJsonValue, rowIdLiteral } from '../data/cellValue';
import { jsonValueSQL } from '../data/valueSql';
import type { WorkerBridge } from '../data/WorkerBridge';
import { buildSelectedRowsQuery } from '../export/ExportQuery';
import { filtersToWhereClause, quoteIdentifier } from '../filters/FilterSQL';
import type { GetCellValueOptions, GetColumnValuesOptions } from './Actions';
import { dataTypeOf, parseDuckDBType, type DuckDBTypeNode } from './duckdbType';
import { QueryError } from './errors';
import type { TableState } from './State';
import type { ColumnSchema } from './types';
import { ROWID_COLUMN } from './types';

/** What a read of values needs of the table. */
export interface ValueSource {
  state: TableState;
  bridge: WorkerBridge;
  /** Throws a `DestroyedError` once the table is destroyed. */
  throwIfDestroyed(): void;
  /** Resolves once the tables the filters in force read are current. */
  ensureFiltersFresh(signal?: AbortSignal): Promise<void>;
}

/** The values of the column `name`: see {@link StateActions.getColumnValues}. */
export async function readColumnValues(
  source: ValueSource,
  name: string,
  opts: GetColumnValuesOptions,
): Promise<unknown[] | Int32Array | Float64Array | BigInt64Array> {
  const { state, bridge } = source;
  source.throwIfDestroyed();
  const schema = state.schema.get();
  const entry = schema.find((c) => c.name === name);
  if (!entry) {
    throw new QueryError(`Column "${name}" not found`, {
      code: 'COLUMN_NOT_FOUND',
      details: { column: name },
    });
  }

  const { limit, offset, scope = 'all', signal } = opts;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new QueryError(`Invalid limit: ${limit} (must be a non-negative integer)`, {
      code: 'INVALID_PAGINATION',
      details: { limit },
    });
  }
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
    throw new QueryError(`Invalid offset: ${offset} (must be a non-negative integer)`, {
      code: 'INVALID_PAGINATION',
      details: { offset },
    });
  }

  // The rows an annotated filter keeps are read from the table of
  // annotated rows, which can trail the store by a moment. Not for the
  // selected rows: they are positions in the view as it shows them, and
  // bringing that table up to date would put other rows there.
  if (scope === 'filtered') {
    try {
      await source.ensureFiltersFresh(signal);
    } finally {
      source.throwIfDestroyed();
    }
  }

  const tbl = state.tableName.get();
  if (!tbl) {
    throw new QueryError('No table loaded', { code: 'NO_TABLE' });
  }

  const pagination =
    (limit !== undefined ? ` LIMIT ${limit}` : '') +
    (offset !== undefined ? ` OFFSET ${offset}` : '');

  const read = valueReadOf(entry);
  const quotedCol = quoteIdentifier(name);
  let sql: string;
  let valKey: string;

  if (scope === 'selected') {
    const selected = state.selectedRows.get();
    if (selected.size === 0) {
      return emptyTypedResult(entry);
    }
    const indices = Array.from(selected);
    for (const idx of indices) {
      if (!Number.isInteger(idx) || idx < 0) {
        throw new QueryError(
          `Invalid rowId in selectedRows: ${idx} (must be a non-negative integer)`,
          { code: 'INVALID_ROWID', details: { rowId: idx } },
        );
      }
    }
    // The column is selected as it is, and read below; the schema says
    // only how to sort: a VARIANT sort column is numbered by its sort key,
    // as the export of a selection numbers it.
    const baseSql = buildSelectedRowsQuery(
      tbl,
      [name],
      state.filters.get(),
      state.sortColumns.get(),
      indices,
      undefined,
      schema,
    );
    if (read === 'raw') {
      sql = pagination ? `SELECT * FROM (${baseSql})${pagination}` : baseSql;
      valKey = name;
    } else {
      // The subquery numbers the rows by the values as they are and
      // returns the selected ones in view order; the outer SELECT reads
      // the value as text, keeping that order, as the pagination wrapper
      // above keeps it.
      sql = `SELECT ${valueReadSQL(read, entry, quotedCol)} AS val FROM (${baseSql})${pagination}`;
      valKey = 'val';
    }
  } else {
    const quotedTbl = quoteIdentifier(tbl);
    const filtersFragment = scope === 'filtered' ? filtersToWhereClause(state.filters.get()) : '';
    const where = filtersFragment ? ` WHERE ${filtersFragment}` : '';
    // Skip ORDER BY when scope='all' has no filter and no sort: the loaders
    // inject __rowid__ in scan order, so the natural scan order already
    // matches and an explicit ORDER BY would be a redundant N log N pass.
    // Not with derived columns: the view that holds them gives its rows in
    // the order of its last ordered window, or as its join with a vector's
    // helper table left them, out of order from some 300,000 rows on.
    const needsExplicitOrder =
      scope !== 'all' ||
      where !== '' ||
      state.sortColumns.get().length > 0 ||
      state.derivedColumns.get().length > 0;
    const value = valueReadSQL(read, entry, quotedCol);
    if (needsExplicitOrder && pagination) {
      // The page's rows are picked by rowid first, and the value read for
      // those rows only. In one SELECT, DuckDB reads the value of every
      // row, `to_json` of a nested one included, before ORDER BY … LIMIT
      // keeps the page: 2.3 s for a page of 1,000 FLOAT[768] values out of
      // 60,000, against 55 ms. Without ORDER BY, it reads only the rows
      // the LIMIT keeps.
      const rowid = `${quotedTbl}.${quoteIdentifier(ROWID_COLUMN)}`;
      const page = `SELECT ${rowid} FROM ${quotedTbl}${where} ORDER BY ${rowid}${pagination}`;
      sql = `SELECT ${value} AS val FROM ${quotedTbl} WHERE ${rowid} IN (${page}) ORDER BY ${rowid}`;
    } else {
      const orderBy = needsExplicitOrder ? ` ORDER BY ${quoteIdentifier(ROWID_COLUMN)}` : '';
      sql = `SELECT ${value} AS val FROM ${quotedTbl}${where}${orderBy}${pagination}`;
    }
    valKey = 'val';
  }

  // Past the query cache: a million numbers are some 44 MB of row objects
  // there, five times the array returned, held until the next filter, sort
  // or derived-column change, and a nested column's JSON text far more.
  const rows = await bridge.query<Record<string, unknown>>(sql, signal, { cache: false });
  source.throwIfDestroyed();
  return materializeColumn(rows, valKey, entry);
}

/** The value of one cell: see {@link StateActions.getCellValue}. */
export async function readCellValue(
  source: ValueSource,
  rowId: number | bigint,
  column: string,
  options: GetCellValueOptions,
): Promise<unknown> {
  const { state, bridge } = source;
  source.throwIfDestroyed();
  const entry = state.schema.get().find((c) => c.name === column);
  if (!entry) {
    throw new QueryError(`Column "${column}" not found`, {
      code: 'COLUMN_NOT_FOUND',
      details: { column },
    });
  }
  const id = rowIdLiteral(rowId);
  const tbl = state.tableName.get();
  if (!tbl) {
    throw new QueryError('No table loaded', { code: 'NO_TABLE' });
  }

  const { signal } = options;
  const read = valueReadOf(entry);
  if (read === 'json') {
    const cell = await fetchCellJson(bridge, tbl, entry, rowId, { signal });
    source.throwIfDestroyed();
    if (cell === undefined) throw rowNotFound(rowId);
    if (cell.text === null) return null;
    return readJsonValue(cell.text, typeNodeOf(entry), 'value');
  }

  const sql =
    `SELECT ${valueReadSQL(read, entry, quoteIdentifier(column))} AS val` +
    ` FROM ${quoteIdentifier(tbl)} WHERE ${quoteIdentifier(ROWID_COLUMN)} = ${id}`;
  const rows = await bridge.query<Record<string, unknown>>(sql, signal, {
    priority: 'elevated',
    cache: false,
  });
  source.throwIfDestroyed();
  const row = rows[0];
  if (row === undefined) throw rowNotFound(rowId);
  return materializeColumn([row], 'val', entry)[0];
}

/**
 * How getColumnValues and getCellValue select a column so that every value
 * arrives exact. Arrow, and the worker's conversion of what it returns, get
 * some types wrong; those are selected in a form that crosses intact.
 *
 * - `'raw'`: as the query returns it.
 * - `'json'`: a nested value, as exact JSON text (`jsonValueSQL`), which
 *   `readJsonValue` turns into JS values. Arrow's own nested values are
 *   wrong for DECIMAL, HUGEINT and INTERVAL inside them, and a VARIANT
 *   cannot cross Arrow at all.
 * - `'text'`: DuckDB's text, kept as text: see {@link TEXT_READ_NAMES}.
 * - `'integer-text'`: DuckDB's text, parsed as a bigint. The worker posts a
 *   BIGINT or UBIGINT as the nearest number, which past 2^53 is another
 *   integer, and a HUGEINT or UHUGEINT arrives as a double, with the wrong
 *   sign at the edges: a UHUGEINT past 2^127 negative (its maximum as -1),
 *   the HUGEINT minimum positive.
 * - `'decimal-text'`: DuckDB's text, parsed as the nearest double.
 * - `'double'`: `CAST(c AS DOUBLE)`: see {@link EXACT_DOUBLE_DIGITS}.
 */
type ValueRead = 'raw' | 'json' | 'text' | 'integer-text' | 'decimal-text' | 'double';

/**
 * Scalar types whose values Arrow returns in a form that does not hold them
 * (duckdb-wasm 1.33, apache-arrow 17), by the upper-case name
 * `parseDuckDBType` gives them: an INTERVAL as an `Int32Array` of two
 * meaningless numbers; a BIT and a BIGNUM as their storage bytes; a
 * GEOMETRY as WKB bytes, where the grid, the exports and a geometry inside
 * a nested value all give its text, `POINT (1 2)`; a TIME WITH TIME ZONE as
 * microseconds since midnight, its offset lost; a TIME_NS as nanoseconds,
 * where a `'time'` column's number is microseconds; and an ENUM as `null`
 * through the worker's cancellable query path (`conn.send`), which every
 * `bridge.query` takes. DuckDB's text for each is exact. A BLOB arrives
 * intact, as a `Uint8Array`, and stays one.
 */
const TEXT_READ_NAMES: ReadonlySet<string> = new Set([
  'INTERVAL',
  'BIT',
  'BITSTRING',
  'BIT VARYING',
  'BIGNUM',
  'VARINT',
  'GEOMETRY',
  'TIME WITH TIME ZONE',
  'TIMETZ',
  'TIME_NS',
  'ENUM',
]);

/** Integer types whose values can lie beyond ±(2^53−1): they materialize as bigints. */
const WIDE_INTEGER_NAMES: ReadonlySet<string> = new Set([
  'BIGINT',
  'INT8',
  'LONG',
  'UBIGINT',
  'HUGEINT',
  'UHUGEINT',
]);

/**
 * The most digits a DECIMAL may have for `CAST(c AS DOUBLE)` to be the
 * double nearest its value: DuckDB divides the unscaled integer by a power
 * of ten, which rounds once while that integer is below 2^53. A wider
 * DECIMAL is read as text, which `Number` rounds once. Arrow's own DECIMAL
 * numbers, with duckdb-wasm's `castDecimalToDouble`, miss the nearest double
 * for 13 to 31 % of values (scales 2 to 10 measured): 1.2345 reads as
 * 1.2345000000000002.
 */
const EXACT_DOUBLE_DIGITS = 15;

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;
const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/** The parsed DuckDB type of `column`. */
function typeNodeOf(column: ColumnSchema): DuckDBTypeNode {
  // `originalType` is required by the type, but a schema built by hand in
  // JavaScript may leave it out.
  return parseDuckDBType(column.originalType ?? '');
}

/** How getColumnValues and getCellValue read `column`: see {@link ValueRead}. */
function valueReadOf(column: ColumnSchema): ValueRead {
  const node = typeNodeOf(column);
  if (column.type === 'nested' || dataTypeOf(node) === 'nested') return 'json';
  // The loaders number rows from 0, far below 2^53: as numbers, the rowids
  // are exact, and cheaper to read than text.
  if (column.name === ROWID_COLUMN) return 'raw';
  if (node.kind !== 'scalar') {
    // A JSON column is text already. A type the parser could not read
    // follows the library's type for it.
    return node.kind === 'unknown' && column.type === 'interval' ? 'text' : 'raw';
  }
  if (TEXT_READ_NAMES.has(node.name)) return 'text';
  if (WIDE_INTEGER_NAMES.has(node.name)) return 'integer-text';
  if (node.dataType === 'decimal') {
    // `DECIMAL` alone is DECIMAL(18,3).
    const precision = node.args.length === 0 ? 18 : Number(node.args[0]);
    return precision <= EXACT_DOUBLE_DIGITS ? 'double' : 'decimal-text';
  }
  return 'raw';
}

/** SQL for the value of `column` (`quotedCol`) as `read` says, without an alias. */
function valueReadSQL(read: ValueRead, column: ColumnSchema, quotedCol: string): string {
  switch (read) {
    case 'raw':
      return quotedCol;
    case 'json':
      return jsonValueSQL(column, quotedCol);
    case 'double':
      return `CAST(${quotedCol} AS DOUBLE)`;
    default:
      return `CAST(${quotedCol} AS VARCHAR)`;
  }
}

/** The typed array a column's values go into when every one fits: see getColumnValues. */
type TypedArrayKind = 'int32' | 'bigint64' | 'float64' | null;

function typedArrayKindOf(column: ColumnSchema, read: ValueRead): TypedArrayKind {
  if (read === 'json') return null;
  if (column.type === 'integer') {
    const node = typeNodeOf(column);
    return node.kind === 'scalar' && WIDE_INTEGER_NAMES.has(node.name) ? 'bigint64' : 'int32';
  }
  if (column.type === 'float' || column.type === 'decimal') return 'float64';
  return null;
}

function emptyTypedResult(
  column: ColumnSchema,
): unknown[] | Int32Array | Float64Array | BigInt64Array {
  switch (typedArrayKindOf(column, valueReadOf(column))) {
    case 'int32':
      return new Int32Array(0);
    case 'bigint64':
      return new BigInt64Array(0);
    case 'float64':
      return new Float64Array(0);
    default:
      return [];
  }
}

/** An integer value as a bigint: from DuckDB's text, a number or a bigint. */
function toBigInt(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : undefined;
  if (typeof value === 'string' && value !== '') {
    try {
      return BigInt(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The values of `key` in `rows` in the typed array `kind` names, or `null`
 * when a value is NULL or does not fit it.
 */
function typedValues(
  rows: Record<string, unknown>[],
  key: string,
  kind: Exclude<TypedArrayKind, null>,
): Int32Array | Float64Array | BigInt64Array | null {
  const len = rows.length;
  // i < len, so rows[i] is defined; assertions encode the invariant.
  switch (kind) {
    case 'int32': {
      const arr = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        const value = rows[i]![key];
        if (value === null || value === undefined) return null;
        const n = Number(value);
        if (!Number.isInteger(n) || n < INT32_MIN || n > INT32_MAX) return null;
        arr[i] = n;
      }
      return arr;
    }
    case 'bigint64': {
      const arr = new BigInt64Array(len);
      for (let i = 0; i < len; i++) {
        const value = toBigInt(rows[i]![key]);
        if (value === undefined || value < INT64_MIN || value > INT64_MAX) return null;
        arr[i] = value;
      }
      return arr;
    }
    case 'float64': {
      const arr = new Float64Array(len);
      for (let i = 0; i < len; i++) {
        const value = rows[i]![key];
        if (value === null || value === undefined) return null;
        arr[i] = Number(value);
      }
      return arr;
    }
  }
}

/**
 * One value read as `read` says, for the `unknown[]` getColumnValues falls
 * back to: NULL as `null`; an integer read as text as a number when exact
 * and a bigint beyond ±(2^53−1); a nested value's JSON text as JS values
 * (`type` is its parsed type).
 */
function readValue(value: unknown, read: ValueRead, type: DuckDBTypeNode | undefined): unknown {
  if (value === null || value === undefined) return null;
  switch (read) {
    case 'json':
      return typeof value === 'string' ? readJsonValue(value, type, 'value') : value;
    case 'integer-text': {
      const n = toBigInt(value);
      if (n === undefined) return value;
      return n >= -MAX_SAFE_BIGINT && n <= MAX_SAFE_BIGINT ? Number(n) : n;
    }
    case 'decimal-text':
      return Number(value);
    default:
      return value;
  }
}

/**
 * The values of `key` in `rows`, read from the form {@link valueReadOf}
 * selected them in: in the typed array {@link typedArrayKindOf} names when
 * every value fits it, else in an `unknown[]` (see getColumnValues).
 */
function materializeColumn(
  rows: Record<string, unknown>[],
  key: string,
  column: ColumnSchema,
): unknown[] | Int32Array | Float64Array | BigInt64Array {
  const read = valueReadOf(column);
  const kind = typedArrayKindOf(column, read);
  if (kind !== null) {
    const typed = typedValues(rows, key, kind);
    if (typed !== null) return typed;
  }
  // Parsed once for the whole column.
  const type = read === 'json' ? typeNodeOf(column) : undefined;
  return rows.map((row) => readValue(row[key], read, type));
}

/** The error for a rowid no row of the table has. */
function rowNotFound(rowId: number | bigint): QueryError {
  return new QueryError(`No row has rowId ${String(rowId)}`, {
    code: 'INVALID_ROWID',
    details: { rowId },
  });
}
