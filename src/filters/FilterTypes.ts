/**
 * Discriminated union types for filters
 *
 * Replaces the old `{ type: string; value: unknown }` with proper
 * per-type interfaces so consumers get type-safe property access.
 */

import type { AnnotationSeverity } from '../annotations/types';

/**
 * Range (`min` ≤ x ≤ `max` by default) filter on a numeric, date, time or
 * interval column. Bounds may be widened to strict comparisons via `maxInclusive` /
 * `minExclusive`. Constructed by histogram brushing or explicit
 * `actions.addFilter({ type: 'range', … })` calls.
 *
 * On an integer or DECIMAL column, give a bound with more digits than a
 * JavaScript number holds as text: see {@link PointFilter.value}.
 */
export interface RangeFilter {
  type: 'range';
  column: string;
  min: number | string | Date;
  max: number | string | Date;
  /** When true, upper bound uses <= instead of <. For the last histogram bin, and bins of whole numbers. */
  maxInclusive?: boolean;
  /** When true, lower bound uses > instead of >=. Used for strict greater-than filters. */
  minExclusive?: boolean;
  /**
   * How the bounds are compared. Left out, they are compared with the
   * column's value: `"col" >= '…'`.
   *
   * `'interval'` writes them as INTERVAL literals: `"col" >= INTERVAL '1 day'`.
   *
   * `'time'` compares the column's time of day, `CAST("col" AS TIME)`, with
   * the bounds as text (`'01:30:00'`). This is how a TIME WITH TIME ZONE
   * column is compared by its time as written, `01:30:00+05:30` as 01:30, the
   * way its chart places it. Compared as TIME WITH TIME ZONE, a bound takes
   * the offset of DuckDB's session time zone and rows compare by instant, so
   * a range can miss rows whose time of day lies inside it. The chart's brush
   * and the filter panel set it on TIME WITH TIME ZONE columns. Do not set it
   * on a TIME_NS column: the cast rounds to microseconds, so
   * `23:59:59.9999999` becomes `24:00:00`.
   *
   * @example
   * // A TIME WITH TIME ZONE column, from 01:30 up to 06:00 as written
   * table.actions.addFilter({
   *   type: 'range',
   *   column: 'pickup_time',
   *   min: '01:30:00',
   *   max: '06:00:00',
   *   valueType: 'time',
   * });
   */
  valueType?: 'interval' | 'time';
}

/**
 * Equality filter (`column = value`). NULL is allowed as a literal value;
 * it generates `column IS NULL`.
 */
export interface PointFilter {
  type: 'point';
  column: string;
  /**
   * The value to match. A JavaScript number keeps 15 to 17 significant
   * digits, so give a longer one on a BIGINT, HUGEINT or DECIMAL column as
   * text, as the filter panel does: DuckDB reads `'1790000000000000350'` as
   * the column's type, every digit. A number the column cannot hold must stay
   * a number, since as text it fails every query with a Conversion Error.
   */
  value: string | number | boolean | Date | null;
  /**
   * What the value is compared with. Left out, it is the column's value:
   * `"col" = 'x'`, where DuckDB reads the literal as the column's type.
   *
   * `'text'` compares the column's DuckDB text instead,
   * `CAST("col" AS VARCHAR) = 'x'`, and takes the value as text (a number or
   * boolean by its `String()` form, a `Date` by its ISO string). This is how a
   * nested column (LIST, ARRAY, STRUCT, MAP, UNION, VARIANT) is matched
   * exactly: its text is what the grid shows, so the cell `[red, green]`
   * matches the value `'[red, green]'`. Compared as a value, the text would
   * be read as a list, struct or map, which fails with a Conversion Error on
   * text that does not read as one; a UNION would read it as one member only
   * (`0` finds the text `'0'` but not the integer `0`, though both show `0`);
   * and a VARIANT fails on any value of another type. The filter panel's
   * "exact" mode sets it on nested columns.
   *
   * A `null` value still filters `"col" IS NULL`.
   *
   * @example
   * // A VARCHAR[] column whose cell reads [red, green]
   * table.actions.addFilter({
   *   type: 'point',
   *   column: 'tags',
   *   value: '[red, green]',
   *   valueType: 'text',
   * });
   */
  valueType?: 'text';
}

/**
 * Set-membership filter (`column IN (values)`). The {@link includeNull} flag
 * widens the predicate to include NULL rows.
 */
export interface SetFilter {
  type: 'set';
  column: string;
  values: unknown[];
  /** When true, NULL rows are included (generates `col IN (...) OR col IS NULL`). */
  includeNull?: boolean;
  /**
   * `'text'` compares the column's DuckDB text with the values, taken as
   * text: `CAST("col" AS VARCHAR) IN (…)`. The `IS NULL` that
   * {@link includeNull} adds still tests the column itself. See
   * {@link PointFilter.valueType}.
   *
   * @example
   * table.actions.addFilter({
   *   type: 'set',
   *   column: 'point',
   *   values: ["{'x': 1.25, 'y': 0.58, 'tier': bronze}", "{'x': 2.0, 'y': 1.5, 'tier': gold}"],
   *   valueType: 'text',
   * });
   */
  valueType?: 'text';
}

/**
 * Set-exclusion filter (`column NOT IN (values)`). Mirror of {@link SetFilter}.
 */
export interface NotSetFilter {
  type: 'not-set';
  column: string;
  values: unknown[];
  /** When true, NULL rows are included (generates `col NOT IN (...) OR col IS NULL`). */
  includeNull?: boolean;
  /**
   * `'text'` compares the column's DuckDB text with the values, taken as
   * text: `CAST("col" AS VARCHAR) NOT IN (…)`. The `IS NULL` that
   * {@link includeNull} adds still tests the column itself. See
   * {@link PointFilter.valueType}.
   *
   * @example
   * // Every row but the empty lists, NULL rows included
   * table.actions.addFilter({
   *   type: 'not-set',
   *   column: 'tags',
   *   values: ['[]'],
   *   includeNull: true,
   *   valueType: 'text',
   * });
   */
  valueType?: 'text';
}

/**
 * NULL / NOT-NULL predicate filter — `column IS NULL` or `column IS NOT NULL`
 * depending on the discriminator value of `type`.
 */
export interface NullFilter {
  type: 'null' | 'not-null';
  column: string;
}

/**
 * String-pattern filter on a categorical column. The {@link mode} value picks
 * the comparison: `contains` / `starts` / `ends` use case-insensitive
 * substring matching; `regex` runs the pattern through DuckDB's RE2 engine
 * (linear-time, ReDoS-resistant), and nowhere else: the page never runs it.
 * The `pattern` field is a literal user string; SQL escaping is handled
 * internally. The filter panel has DuckDB check a pattern before it applies
 * it; one added in code that DuckDB cannot read fails the table's queries.
 */
export interface PatternFilter {
  type: 'pattern';
  column: string;
  pattern: string;
  mode: 'contains' | 'starts' | 'ends' | 'regex';
}

/**
 * Raw-SQL `WHERE`-clause fragment filter. Spliced verbatim into the active
 * query — see the trust-boundary note on {@link RawSQLFilter.sql}.
 */
export interface RawSQLFilter {
  type: 'raw-sql';
  column: string; // Synthetic key: '__raw_sql_<id>__'
  /**
   * SQL WHERE-clause fragment (no `WHERE` keyword).
   *
   * **Trust boundary.** Spliced verbatim into the query when filters are
   * evaluated. The library validates parseability via DuckDB
   * (`actions.validateSQLFilter`) but does not constrain semantics —
   * subqueries, UNIONs, and CTEs that DuckDB accepts will run with the
   * library's data access. Treat as trusted developer input; sanitise
   * at the host application layer if end users author the SQL.
   */
  sql: string;
  /**
   * Human-readable label for the filter chip. Widened to allow explicit
   * `undefined` so call sites that pass through an optional caller-supplied
   * label don't have to conditionally spread.
   */
  label?: string | undefined;
  id: string; // Unique identifier (a random UUID)
}

/**
 * Keeps the rows that have annotations: the rows with a row-scope or a
 * cell-scope annotation in `table.annotations`, of the severities
 * {@link AnnotatedFilter.severities} names. A column-scope annotation singles
 * out no row, so it keeps none.
 *
 * `actions.showAnnotatedRows()` adds one and `actions.hideAnnotatedRows()`
 * removes it. There is at most one, as every annotated filter has the same
 * synthetic column key, `'__annotated__'`. The rows it keeps follow the
 * annotations: adding or removing one while the filter is on updates the
 * view in place, keeping its scroll position and the cursor on its row, and
 * fires `filterChange` with the same filters and the new count. A change
 * that keeps the same rows, such as an edited message or another severity
 * on a row already kept, leaves the view as it is. The severity filter
 * (`annotations.setSeverityFilter`) changes which tints show, not which
 * rows this keeps.
 *
 * It reads a DuckDB table of the annotated rows that the table keeps for
 * it, named from {@link AnnotatedFilter.table}: `filtersToWhereClause`
 * writes it as `"__rowid__" IN (SELECT "__rowid__" FROM …)`, which works on
 * the base table and on its derived-column view alike.
 *
 * @example
 * table.actions.showAnnotatedRows({ severities: ['error', 'warning'] });
 * table.state.filters.get();
 * // [{ type: 'annotated', column: '__annotated__', severities: ['error', 'warning'], table: 'orders' }]
 */
export interface AnnotatedFilter {
  type: 'annotated';
  /** Synthetic key, the same for every annotated filter: it filters no column. */
  column: '__annotated__';
  /**
   * The severities whose annotations keep a row. Left out or empty, an
   * annotation of any severity does.
   */
  severities?: AnnotationSeverity[] | undefined;
  /**
   * The base table whose annotated rows the filter keeps: the DuckDB table
   * the data loaded into, not a derived-column view. `actions.addFilter`
   * sets it to the table's own, and so do a session restore and a preset
   * load, so a filter written by hand can leave it out. Without it the
   * filter keeps no row.
   */
  table?: string | undefined;
}

/**
 * Discriminated union of every filter shape understood by the library.
 * `actions.addFilter`, `state.filters`, the export pipeline, and
 * `filtersToWhereClause` all consume this union directly.
 */
export type Filter =
  | RangeFilter
  | PointFilter
  | SetFilter
  | NotSetFilter
  | NullFilter
  | PatternFilter
  | RawSQLFilter
  | AnnotatedFilter;

/** String literal union of every {@link Filter} discriminator value. */
export type FilterType = Filter['type'];
