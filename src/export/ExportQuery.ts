/**
 * ExportQuery - Shared query building and row-fetching logic for export modules.
 *
 * Provides SQL query builders, batching, contiguous-range optimization, and
 * column resolution used by both CSV and JSON exporters.
 *
 * CSV and JSON exports read some columns in another form than the values
 * Arrow returns (see {@link exportColumnRead}): nested values as exact
 * JSON, dates, times and a few other scalars as DuckDB's text (a TIMESTAMP
 * WITH TIME ZONE in UTC), and a DECIMAL as the double nearest its value.
 * Parquet export reads a column as it is, since a Parquet file holds nested
 * values and dates natively, but for the few types it holds only in part (see
 * `buildParquetQuery`).
 */

import { watchDataChanges } from '../core/dataChanges';
import { dataTypeOf, holdsVariant, parseDuckDBType, type DuckDBTypeNode } from '../core/duckdbType';
import { ExportError, QueryError } from '../core/errors';
import { sortDirectionSQL } from '../core/sortDirection';
import type { TableState } from '../core/State';
import { ROWID_COLUMN, type ColumnSchema, type Filter, type SortColumn } from '../core/types';
import { jsonValueSQL } from '../data/valueSql';
import type { WorkerBridge } from '../data/WorkerBridge';
import { quoteIdentifier, filtersToWhereClause } from '../filters/FilterSQL';

/** Bundles all state dependencies as plain values (not Signals) */
export interface ExportContext {
  bridge: WorkerBridge;
  filters: Filter[];
  sortColumns: SortColumn[];
  selectedRows: Set<number>;
  columnOrder: string[];
  /**
   * The table's columns. One marked `isDerived` says that the table is a
   * view of derived columns, whose rows a Parquet export has to sort.
   */
  schema: ColumnSchema[];
  /**
   * Whether the table may have changed since the export began. The exports
   * that read a `TableState` set it ({@link exportContextOf}); one given
   * plain values cannot know.
   *
   * @internal
   */
  dataChanged?: (() => boolean) | undefined;
}

/** What an export of the table `state` shows reads, as it is at this call. */
export function exportContextOf(
  state: TableState,
  bridge: WorkerBridge,
  selectedRows: Set<number> = state.selectedRows.get(),
): ExportContext {
  return {
    bridge,
    filters: state.filters.get(),
    sortColumns: state.sortColumns.get(),
    selectedRows,
    columnOrder: state.columnOrder.get(),
    schema: state.schema.get(),
    dataChanged: watchDataChanges(state),
  };
}

/** Number of rows to fetch per query batch */
export const BATCH_SIZE = 10_000;

/** Maximum number of selected-row indices per IN clause chunk */
export const INDEX_CHUNK_SIZE = 10_000;

/**
 * The most values a set filter may have for DuckDB (1.5.4) to test them row
 * by row, as `c = 'a' OR c = 'b'`. From one more on it may join the table
 * with the list of values: see {@link readsInStoredOrder}.
 */
export const SCANNED_SET_VALUES = 4;

type RowData = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Column resolution
// ---------------------------------------------------------------------------

/**
 * Resolve which columns to export based on the option value.
 *
 * Returns column names in the appropriate order, validated against the schema.
 * When `option === 'all'`, library-synthesized system columns (e.g.
 * `__rowid__`) are excluded so default exports round-trip cleanly. Callers
 * that want system columns must pass them in an explicit string array.
 */
export function resolveColumns(
  option: 'all' | string[],
  context: Pick<ExportContext, 'columnOrder' | 'schema'>,
): string[] {
  if (option === 'all') {
    const systemNames = new Set(context.schema.filter((c) => c.system === true).map((c) => c.name));
    return systemNames.size === 0
      ? context.columnOrder
      : context.columnOrder.filter((n) => !systemNames.has(n));
  }
  // Explicit column list — validate against schema, but do NOT filter system
  // columns: the caller has explicitly opted in.
  const schemaNames = new Set(context.schema.map((c) => c.name));
  return option.filter((name) => schemaNames.has(name));
}

/**
 * Detect whether a sorted array of indices forms a contiguous range.
 *
 * Returns the start and length if contiguous, or null otherwise.
 * The input must already be sorted ascending.
 */
export function isContiguousRange(
  sortedIndices: number[],
): { start: number; length: number } | null {
  if (sortedIndices.length === 0) return null;
  // After length===0 early-return, [0] and [length-1] are non-null.
  const start = sortedIndices[0]!;
  const length = sortedIndices.length;
  if (sortedIndices[length - 1]! - start === length - 1) {
    return { start, length };
  }
  return null;
}

// ---------------------------------------------------------------------------
// How each column is read
// ---------------------------------------------------------------------------

/**
 * Scalar types, other than dates and times, that a CSV or JSON export reads
 * as DuckDB's text, by the upper-case name `parseDuckDBType` gives them.
 * Arrow carries their values in a form no file can use: an INTERVAL as an
 * `Int32Array` that does not hold it (apache-arrow 17), and a BLOB, BIT,
 * GEOMETRY or BIGNUM as bytes, which a CSV cell would print as `170,187`.
 * An ENUM value read through the worker's cancellable query path
 * (`conn.send`, as every `bridge.query` runs) comes back `null`
 * (duckdb-wasm 1.33), while its text is exact. Dates and times are read as
 * text by their type: see {@link exportColumnRead}.
 */
const TEXT_SCALAR_NAMES: ReadonlySet<string> = new Set([
  'INTERVAL',
  'BLOB',
  'BYTEA',
  'BINARY',
  'VARBINARY',
  'BIT',
  'BITSTRING',
  'BIT VARYING',
  'GEOMETRY',
  'BIGNUM',
  'VARINT',
  'ENUM',
]);

/** The names of a TIMESTAMP WITH TIME ZONE, which an export writes in UTC. */
const ZONED_TIMESTAMP_NAMES: ReadonlySet<string> = new Set([
  'TIMESTAMP WITH TIME ZONE',
  'TIMESTAMPTZ',
]);

/**
 * The most digits a DECIMAL may have for `CAST(c AS DOUBLE)` to be the
 * double nearest its value: DuckDB divides the unscaled integer by a power
 * of ten, which rounds once while that integer is below 2^53. A wider
 * DECIMAL is read through its text, which DuckDB's parser rounds to the
 * nearest double; the plain cast of one misses it for some values (9 % of
 * DECIMAL(18,17) and 10 % of DECIMAL(28,10) values measured).
 */
const EXACT_DOUBLE_DIGITS = 15;

/** How a CSV or JSON export reads a column: see {@link exportColumnRead}. */
export type ExportColumnRead = 'raw' | 'text' | 'timestamp' | 'utc' | 'json' | 'double';

/**
 * How a CSV or JSON export reads `column`:
 *
 * - `'json'`: a nested value (LIST, ARRAY, STRUCT, MAP, UNION, VARIANT), as
 *   exact JSON text from `jsonValueSQL`: `[1.25,2.5]`, `{"x":1,"tier":"b"}`,
 *   `{"num":42}` for a UNION. Arrow's own nested values are wrong for
 *   DECIMAL, HUGEINT and INTERVAL inside them, and a VARIANT cannot cross
 *   Arrow at all. Dates and times inside stay DuckDB's text.
 * - `'text'`: a DATE or a TIME of any kind, and an INTERVAL, BLOB, BIT,
 *   GEOMETRY, BIGNUM or ENUM, as DuckDB's text, `CAST(c AS VARCHAR)`:
 *   `2024-01-02`, `03:04:05.5`, `12:34:56+05:30`. Arrow gives a DATE as
 *   epoch milliseconds, a TIME as microseconds since midnight (a TIME WITH
 *   TIME ZONE's offset lost), a TIME_NS as nanoseconds, and the others as
 *   {@link TEXT_SCALAR_NAMES} says.
 * - `'timestamp'`: a TIMESTAMP, TIMESTAMP_S, TIMESTAMP_MS or TIMESTAMP_NS,
 *   as DuckDB's text, every digit and no zone, as the column has none:
 *   `2024-01-02 03:04:05.123456789`. Arrow gives any timestamp as epoch
 *   milliseconds, a TIMESTAMP_NS's nanoseconds rounded, and throws on
 *   `±infinity` (`9223372036854775 is not safe to convert to a number`),
 *   which failed the whole export; it reads a TIMESTAMP_NS's `infinity` as
 *   `9223372036854.775`.
 * - `'utc'`: a TIMESTAMP WITH TIME ZONE, as its text in UTC ending in `Z`
 *   (`2024-01-02 03:04:05.5Z`) whatever the session's time zone; see
 *   {@link utcTimestampText}.
 * - `'double'`: a DECIMAL, as the double nearest its value (see
 *   {@link EXACT_DOUBLE_DIGITS}), so that `0.35` is written `0.35`. Arrow's
 *   DECIMAL numbers, with duckdb-wasm's `castDecimalToDouble`, which
 *   multiplies by 10^-scale, miss it for many values, 13 % of the
 *   DECIMAL(10,2) values from 0 to 200: `0.35000000000000003`,
 *   `19.990000000000002`.
 * - `'raw'`: everything else, as the query returns it. A JSON column is
 *   already text, and stays as it is.
 *
 * DuckDB's text writes `infinity`, `-infinity` and a date before year 1 as
 * `0044-03-15 (BC)`, and drops a fraction's trailing zeros. CSV and the
 * clipboard keep the space between date and time, the form spreadsheets
 * read for a DATE or TIMESTAMP (some show a TIMESTAMP WITH TIME ZONE's `Z`
 * as text); a JSON export puts `T` there (see
 * {@link exportTimestampColumns}).
 *
 * The type is read from `originalType`; a column the library types
 * `'nested'` is read as JSON whatever that says.
 */
export function exportColumnRead(column: ColumnSchema): ExportColumnRead {
  // `originalType` is required by the type, but a schema built by hand in
  // JavaScript may leave it out.
  const node = parseDuckDBType(column.originalType ?? '');
  if (column.type === 'nested' || dataTypeOf(node) === 'nested') return 'json';
  if (node.kind === 'scalar') {
    if (TEXT_SCALAR_NAMES.has(node.name)) return 'text';
    switch (node.dataType) {
      case 'date':
      case 'time':
        return 'text';
      case 'timestamp':
        return ZONED_TIMESTAMP_NAMES.has(node.name) ? 'utc' : 'timestamp';
      case 'decimal':
        return 'double';
      default:
        return 'raw';
    }
  }
  // A type the parser could not read follows the library's type for it.
  return node.kind === 'unknown' && column.type === 'interval' ? 'text' : 'raw';
}

/** SQL for a DECIMAL column's value as the double nearest it, without an alias. */
function decimalAsDouble(column: ColumnSchema, quoted: string): string {
  const node = parseDuckDBType(column.originalType ?? '');
  // `DECIMAL` alone is DECIMAL(18,3).
  const precision = node.kind === 'scalar' && node.args.length > 0 ? Number(node.args[0]) : 18;
  return precision <= EXACT_DOUBLE_DIGITS
    ? `CAST(${quoted} AS DOUBLE)`
    : `CAST(CAST(${quoted} AS VARCHAR) AS DOUBLE)`;
}

/**
 * SQL for a TIMESTAMP WITH TIME ZONE column's value as text in UTC ending
 * in `Z`, without an alias: `2024-01-02 03:04:05.5Z`.
 *
 * DuckDB's own text of the value follows the session's time zone
 * (`2024-01-01 22:04:05.5-05` in New York), which a table loaded with
 * `sourceOptions.timezone` leaves set. `make_timestamp(epoch_us(c))` is the
 * same instant as a TIMESTAMP in UTC, with no zone lookup and no need for
 * ICU: 0.93 s per 10 million values, against 3.9 s for
 * `timezone('UTC', c)`. `epoch_us` of `±infinity` is NULL, so infinity
 * keeps its own text, `infinity` or `-infinity`. The text ends in `Z`
 * rather than DuckDB's `+00`: the library's loaders do not read `+00`, nor
 * does JavaScript's `Date` in the form a JSON export writes,
 * `2024-01-02T03:04:05.5+00`.
 */
function utcTimestampText(quoted: string): string {
  return (
    `CASE WHEN isfinite(${quoted}) ` +
    `THEN CAST(make_timestamp(epoch_us(${quoted})) AS VARCHAR) || 'Z' ` +
    `ELSE CAST(${quoted} AS VARCHAR) END`
  );
}

/**
 * The columns of `columns` that an export reads as JSON text (see
 * {@link exportColumnRead}), each with its parsed type, for the exporters
 * to turn that text into cells. Parsed once per export, not once per row.
 */
export function exportJsonColumns(
  columns: readonly string[],
  schema: readonly ColumnSchema[],
): Map<string, DuckDBTypeNode> {
  const byName = new Map(schema.map((column) => [column.name, column] as const));
  const types = new Map<string, DuckDBTypeNode>();
  for (const name of columns) {
    const column = byName.get(name);
    if (column && exportColumnRead(column) === 'json') {
      types.set(name, parseDuckDBType(column.originalType ?? ''));
    }
  }
  return types;
}

/**
 * The columns of `columns` that an export reads as a timestamp's text
 * (`'timestamp'` or `'utc'`, see {@link exportColumnRead}), in which a JSON
 * export puts `T` between date and time.
 */
export function exportTimestampColumns(
  columns: readonly string[],
  schema: readonly ColumnSchema[],
): Set<string> {
  const byName = new Map(schema.map((column) => [column.name, column] as const));
  const names = new Set<string>();
  for (const name of columns) {
    const column = byName.get(name);
    const read = column && exportColumnRead(column);
    if (read === 'timestamp' || read === 'utc') names.add(name);
  }
  return names;
}

/**
 * The select list for `columns`. Without `schema`, every column is read as
 * it is (callers from before projections existed).
 * With it, each column is read as {@link exportColumnRead} says, under its
 * own name: `CAST(to_json("tags") AS VARCHAR) AS "tags"`. A column the
 * schema does not know is read as it is: a Parquet export gives the columns
 * it writes as text alone.
 */
function selectList(
  columns: readonly string[],
  schema: readonly ColumnSchema[] | undefined,
): string {
  if (!schema) return columns.map(quoteIdentifier).join(', ');
  const byName = new Map(schema.map((column) => [column.name, column] as const));
  return columns
    .map((name) => {
      const quoted = quoteIdentifier(name);
      const column = byName.get(name);
      if (!column) return quoted;
      switch (exportColumnRead(column)) {
        case 'json':
          return `${jsonValueSQL(column, quoted)} AS ${quoted}`;
        case 'text':
        case 'timestamp':
          return `CAST(${quoted} AS VARCHAR) AS ${quoted}`;
        case 'utc':
          return `${utcTimestampText(quoted)} AS ${quoted}`;
        case 'double':
          return `${decimalAsDouble(column, quoted)} AS ${quoted}`;
        default:
          return quoted;
      }
    })
    .join(', ');
}

// ---------------------------------------------------------------------------
// SQL query builders
// ---------------------------------------------------------------------------

/**
 * The sort keys of an export query, each column qualified with the table,
 * and `__rowid__ ASC` last unless the user already sorts on it:
 * `"t"."name" ASC, "t"."__rowid__" ASC`.
 *
 * @param sortKeyColumns - Columns ordered by `create_sort_key(…)` instead,
 *   for a window: see {@link buildSelectedRowsQuery}.
 */
function orderByList(
  sortColumns: SortColumn[],
  tableName: string,
  sortKeyColumns?: ReadonlySet<string>,
): string {
  const table = quoteIdentifier(tableName);
  const parts = sortColumns.map((s) => {
    const column = `${table}.${quoteIdentifier(s.column)}`;
    const direction = sortDirectionSQL(s.direction);
    // NULLS LAST is DuckDB's default order for both directions, as the
    // grid's plain ORDER BY gets it.
    return sortKeyColumns?.has(s.column)
      ? `create_sort_key(${column}, '${direction} NULLS LAST')`
      : `${column} ${direction}`;
  });
  if (!sortColumns.some((s) => s.column === ROWID_COLUMN)) {
    parts.push(`${table}.${quoteIdentifier(ROWID_COLUMN)} ASC`);
  }
  return parts.join(', ');
}

/**
 * Build an `ORDER BY` clause for export queries on `tableName`.
 *
 * Always appends `__rowid__ ASC` as the final tiebreaker (skipping the
 * append if the user already sorts on `__rowid__`). DuckDB's ORDER BY is
 * non-deterministic for ties, so without a tiebreaker:
 * - `fetchBatchedRows` issues `LIMIT … OFFSET …` queries with monotonically
 *   increasing OFFSET; ties at batch boundaries can duplicate or skip rows
 *   in the resulting CSV/JSON file.
 * - `buildSelectQuery` (single-shot Parquet export) produces files that
 *   differ in row order within tie groups across re-exports
 *   (reproducibility issue).
 *
 * Every column is qualified with the table: `ORDER BY "t"."tags" ASC,
 * "t"."__rowid__" ASC`. A column the select list reads as text keeps its
 * own name as the alias (`CAST(to_json("tags") AS VARCHAR) AS "tags"`), and
 * an unqualified `ORDER BY "tags"` binds to that alias, sorting rows by the
 * text (`[10]` before `[9]`, `12345-01-02` before `1969-07-20`) rather than
 * by the value as the grid does.
 * The table's name works for a derived-column VIEW as for a table.
 *
 * Mirrors the idiom used in `Actions.getColumnValues` (core/columnValues.ts)
 * and the loader's table-recreation paths (worker/loaders/common.ts).
 */
export function buildOrderByClause(sortColumns: SortColumn[], tableName: string): string {
  return ` ORDER BY ${orderByList(sortColumns, tableName)}`;
}

/**
 * Whether DuckDB finds the rows a filter keeps by looking at each row alone,
 * and so gives them in the order it stores them. Not for a filter it may
 * answer with a join, which holds small groups of rows back while a larger
 * one overtakes them, or gives them in the order of its hash table: a set of
 * five texts or more (two rows of a million came out in another place), the
 * annotated rows, and whatever a raw SQL filter says.
 */
function keepsStoredOrder(filter: Filter): boolean {
  switch (filter.type) {
    case 'annotated':
    case 'raw-sql':
      return false;
    case 'set':
      return filter.values.length <= SCANNED_SET_VALUES;
    default:
      return true;
  }
}

/**
 * Whether the rows of a table that pass `filters` come in the order of the
 * grid without an `ORDER BY`: there is no sort, so that order is
 * `__rowid__`, which the loaders number in the order they store the rows,
 * and DuckDB (one thread, `preserve_insertion_order` on) reads them in it.
 *
 * Not with derived columns: the view that holds them gives its rows in the
 * order of its last window, or as its join with a vector's helper table left
 * them. Nor with a filter that may become a join ({@link keepsStoredOrder}).
 */
export function readsInStoredOrder(
  context: Pick<ExportContext, 'schema' | 'sortColumns'>,
  filters: readonly Filter[],
): boolean {
  return (
    context.sortColumns.length === 0 &&
    !context.schema.some((column) => column.isDerived) &&
    filters.every(keepsStoredOrder)
  );
}

/**
 * Build a SELECT query without LIMIT/OFFSET.
 * Used by Parquet export where DuckDB handles the entire result set via COPY.
 *
 * @param sortColumns - The sort, or `null` to leave `ORDER BY` out, where
 *   {@link readsInStoredOrder} allows it. DuckDB sorts complete rows: it
 *   holds every exported column of every row a second time.
 * @param schema - Read columns as {@link exportColumnRead} says; without
 *   it, every column is read as it is.
 */
export function buildSelectQuery(
  tableName: string,
  columns: string[],
  filters: Filter[],
  sortColumns: SortColumn[] | null,
  schema?: readonly ColumnSchema[],
): string {
  let sql = `SELECT ${selectList(columns, schema)} FROM ${quoteIdentifier(tableName)}`;

  if (filters.length > 0) {
    const where = filtersToWhereClause(filters);
    if (where) {
      sql += ` WHERE ${where}`;
    }
  }

  if (sortColumns) sql += buildOrderByClause(sortColumns, tableName);
  return sql;
}

/**
 * Build one batch of an export: `LIMIT` rows from `OFFSET` in the sorted,
 * filtered view.
 *
 * Two steps, in one query: a subquery picks the batch's rows by
 * `__rowid__`, then the outer SELECT reads the columns of those rows only,
 * sorted again the same way:
 *
 * ```sql
 * SELECT CAST(to_json("emb") AS VARCHAR) AS "emb" FROM "t"
 * WHERE "t"."__rowid__" IN (SELECT "t"."__rowid__" FROM "t" WHERE … ORDER BY … LIMIT 10000 OFFSET 30000)
 * ORDER BY …
 * ```
 *
 * In a single SELECT, DuckDB computes the select list for every row of the
 * view before `ORDER BY … LIMIT` keeps the batch: `to_json` of every
 * nested value, some 15,000 characters for a `FLOAT[768]`, to keep 10,000
 * of them. A 10-row clipboard copy at row 30,000 of 100,000 such rows took
 * 4 s, and is now a few milliseconds. The order ends with `__rowid__`, so
 * it is total, and sorting the batch's rows again gives them in the same
 * order, ties included.
 *
 * @param schema - Read columns as {@link exportColumnRead} says; without
 *   it, every column is read as it is.
 */
export function buildBaseQuery(
  tableName: string,
  columns: string[],
  filters: Filter[],
  sortColumns: SortColumn[],
  limit: number,
  offset: number,
  schema?: readonly ColumnSchema[],
): string {
  const table = quoteIdentifier(tableName);
  const rowid = `${table}.${quoteIdentifier(ROWID_COLUMN)}`;
  const orderBy = buildOrderByClause(sortColumns, tableName);

  let page = `SELECT ${rowid} FROM ${table}`;
  if (filters.length > 0) {
    const where = filtersToWhereClause(filters);
    if (where) {
      page += ` WHERE ${where}`;
    }
  }
  page += `${orderBy} LIMIT ${limit} OFFSET ${offset}`;

  return `SELECT ${selectList(columns, schema)} FROM ${table} WHERE ${rowid} IN (${page})${orderBy}`;
}

/**
 * Build a query for the rows at `indices` (0-based positions in the sorted,
 * filtered view), in that view's order.
 *
 * As in {@link buildBaseQuery}, a subquery picks the rows by `__rowid__`, and
 * the outer SELECT reads the columns of those rows only:
 *
 * ```sql
 * SELECT "id", "name" FROM "t" WHERE "t"."__rowid__" IN (
 *   SELECT "__rowid__" FROM (
 *     SELECT "t"."__rowid__", ROW_NUMBER() OVER(ORDER BY …) - 1 AS __row_idx__ FROM "t" WHERE …
 *   ) WHERE __row_idx__ IN (3, 5)
 * ) ORDER BY …
 * ```
 *
 * The window holds a row id and the sort keys of each row. With every
 * exported column in it, two rows of 200,000 with 1,000 `DOUBLE` columns ran
 * out of memory, and a source column named `__row_idx__` was taken for the
 * positions.
 *
 * A sort column whose type is or holds a VARIANT is ordered in the window
 * by `create_sort_key(c, 'ASC NULLS LAST')`: a window's ORDER BY compares
 * VARIANT values one by one and throws on two of different kinds ("Can't
 * compare values of type BIGINT and type VARCHAR", DuckDB 1.5.4), where a
 * plain ORDER BY, as the grid sorts, orders them by their sort keys. The
 * key gives the same order. The sort columns' types are looked up in
 * `sortSchema`; with neither it nor `schema`, every sort column is ordered
 * as it is.
 *
 * @param schema - Read columns as {@link exportColumnRead} says. Without it,
 *   every column is read as it is.
 * @param sortSchema - Where to find the sort columns' types. Defaults to
 *   `schema`. A caller that reads the columns as they are passes it alone:
 *   `getColumnValues`, which reads the value itself in a query around this
 *   one, and the Parquet export, which writes every column natively.
 */
export function buildSelectedRowsQuery(
  tableName: string,
  columns: string[],
  filters: Filter[],
  sortColumns: SortColumn[],
  indices: number[],
  schema?: readonly ColumnSchema[],
  sortSchema: readonly ColumnSchema[] | undefined = schema,
): string {
  const table = quoteIdentifier(tableName);
  const rowid = quoteIdentifier(ROWID_COLUMN);

  const sortKeyColumns = new Set<string>();
  if (sortSchema) {
    for (const sort of sortColumns) {
      const column = sortSchema.find((c) => c.name === sort.column);
      if (column && holdsVariant(parseDuckDBType(column.originalType ?? ''))) {
        sortKeyColumns.add(sort.column);
      }
    }
  }
  // The order ends with `__rowid__`, as every ORDER BY here: without it,
  // ROW_NUMBER() would number ties in any order, and the positions of a
  // selection would name other rows from one query to the next.
  const over = `ORDER BY ${orderByList(sortColumns, tableName, sortKeyColumns)}`;

  let numbered = `SELECT ${table}.${rowid}, ROW_NUMBER() OVER(${over}) - 1 AS __row_idx__ FROM ${table}`;
  if (filters.length > 0) {
    const where = filtersToWhereClause(filters);
    if (where) {
      numbered += ` WHERE ${where}`;
    }
  }

  const picked = `SELECT ${rowid} FROM (${numbered}) WHERE __row_idx__ IN (${indices.join(', ')})`;
  return (
    `SELECT ${selectList(columns, schema)} FROM ${table} WHERE ${table}.${rowid} IN (${picked})` +
    buildOrderByClause(sortColumns, tableName)
  );
}

// ---------------------------------------------------------------------------
// Generic row fetcher
// ---------------------------------------------------------------------------

/**
 * How export batches are queried: past the bridge's query cache. A batch
 * is up to 10,000 rows, and a nested value arrives as its JSON text, some
 * 15,000 characters for a `FLOAT[768]`: the cache kept every batch of an
 * export until the next filter, sort or derived-column change, 460 MB
 * after a 30,000-row export of one such column, and evicted the chart and
 * stats results it is there for. Nothing reads a batch twice.
 */
const EXPORT_QUERY_OPTIONS = { cache: false, own: true } as const;

/**
 * Fetch all rows matching the given scope, calling `onBatch` for each batch
 * of result rows. Handles batching, scope-based WHERE, contiguous-range
 * optimization for selected rows, and abort checking.
 *
 * Columns are read as {@link exportColumnRead} says for `context.schema`:
 * a nested column's value arrives as its JSON text; a date, time or
 * timestamp, or an INTERVAL, BLOB, BIT, GEOMETRY, BIGNUM or ENUM value, as
 * DuckDB's text, a TIMESTAMP WITH TIME ZONE in UTC with `Z`; a DECIMAL as
 * the double nearest its value.
 *
 * The batches skip the bridge's query cache ({@link EXPORT_QUERY_OPTIONS}).
 */
export async function fetchAllRows(
  tableName: string,
  columns: string[],
  scope: 'all' | 'filtered' | 'selected',
  context: ExportContext,
  onBatch: (rows: RowData[]) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (scope === 'selected') {
    await fetchSelectedRows(tableName, columns, context, onBatch, signal);
  } else {
    await fetchBatchedRows(tableName, columns, scope, context, onBatch, signal);
  }
}

/**
 * A reader of an export's batches, one query each. They are of one table, or
 * the export stops: a load and a derived column's change leave the name with
 * other rows. The first batch alone is of one table whatever changes, so an
 * export of one batch stops only when that change made its query fail.
 */
function batchReader(
  context: ExportContext,
  signal: AbortSignal | undefined,
): (sql: string) => Promise<RowData[]> {
  const stopped = (cause?: unknown): ExportError =>
    new ExportError('The data changed while it was being exported. Export it again.', {
      code: 'EXPORT_DATA_CHANGED',
      cause,
    });
  let batches = 0;

  return async (sql) => {
    let rows: RowData[];
    try {
      rows = await context.bridge.query<RowData>(sql, signal, EXPORT_QUERY_OPTIONS);
    } catch (error) {
      // A failed worker keeps its own error, which the table reports once.
      const queryFailed = error instanceof QueryError && !signal?.aborted;
      throw queryFailed && context.dataChanged?.() ? stopped(error) : error;
    }
    if (++batches > 1 && context.dataChanged?.()) throw stopped();
    return rows;
  };
}

async function fetchBatchedRows(
  tableName: string,
  columns: string[],
  scope: 'all' | 'filtered',
  context: ExportContext,
  onBatch: (rows: RowData[]) => void,
  signal?: AbortSignal,
): Promise<void> {
  const filters = scope === 'filtered' ? context.filters : [];
  const readBatch = batchReader(context, signal);
  let offset = 0;

  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError');
    }

    const sql = buildBaseQuery(
      tableName,
      columns,
      filters,
      context.sortColumns,
      BATCH_SIZE,
      offset,
      context.schema,
    );

    const rows = await readBatch(sql);
    if (rows.length > 0) {
      onBatch(rows);
    }

    if (rows.length < BATCH_SIZE) break;
    offset += BATCH_SIZE;
  }
}

/** Rows of the view that one query reads: a run of them, or single positions. */
type SelectionBatch = { offset: number; limit: number } | { indices: number[] };

/**
 * Split a selection into the batches that read it, in view order.
 *
 * A run of positions without a gap is read as a page of the view
 * ({@link buildBaseQuery}), which costs a fraction of numbering the whole
 * view to find them: 0.16 s against 0.7 s for 299,999 rows of 300,000. The
 * positions between long runs are gathered, up to {@link INDEX_CHUNK_SIZE}
 * of them, so that a selection with many gaps does not become many queries.
 *
 * @param positions - Sorted ascending, without duplicates.
 */
function* selectionBatches(positions: readonly number[]): Generator<SelectionBatch> {
  let gathered: number[] = [];
  function* flush(): Generator<SelectionBatch> {
    if (gathered.length === 0) return;
    const run = isContiguousRange(gathered);
    yield run ? { offset: run.start, limit: run.length } : { indices: gathered };
    gathered = [];
  }

  for (let start = 0; start < positions.length;) {
    let end = start + 1;
    while (end < positions.length && positions[end] === positions[end - 1]! + 1) end++;

    if (end - start >= BATCH_SIZE) {
      yield* flush();
      for (let i = start; i < end; i += BATCH_SIZE) {
        yield { offset: positions[i]!, limit: Math.min(BATCH_SIZE, end - i) };
      }
    } else {
      for (let i = start; i < end; i++) {
        gathered.push(positions[i]!);
        if (gathered.length === INDEX_CHUNK_SIZE) yield* flush();
      }
    }
    start = end;
  }
  yield* flush();
}

async function fetchSelectedRows(
  tableName: string,
  columns: string[],
  context: ExportContext,
  onBatch: (rows: RowData[]) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { filters, sortColumns, schema } = context;
  const positions = Array.from(context.selectedRows).sort((a, b) => a - b);
  const readBatch = batchReader(context, signal);

  for (const batch of selectionBatches(positions)) {
    if (signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError');
    }

    const sql =
      'indices' in batch
        ? buildSelectedRowsQuery(tableName, columns, filters, sortColumns, batch.indices, schema)
        : buildBaseQuery(
            tableName,
            columns,
            filters,
            sortColumns,
            batch.limit,
            batch.offset,
            schema,
          );

    const rows = await readBatch(sql);
    if (rows.length > 0) {
      onBatch(rows);
    }

    // The view ended within this run: the positions after it name no row.
    if ('limit' in batch && rows.length < batch.limit) break;
  }
}
