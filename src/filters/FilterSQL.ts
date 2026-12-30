/**
 * FilterSQL - SQL generation utilities for filters
 *
 * Converts Filter objects to SQL WHERE clause fragments.
 * Moved from HistogramData.ts to a shared location since these are
 * general-purpose SQL utilities used across all visualization types.
 */

import { annotatedRowsTableName } from '../annotations/annotatedRowsSource';
import { ALL_SEVERITIES_MASK } from '../annotations/severity';
import { SQLValidationError } from '../core/errors';
import { ROWID_COLUMN } from '../core/types';
import type { AnnotatedFilter, Filter, NotSetFilter, SetFilter } from '../core/types';
import { annotatedFilterMask } from './annotatedFilters';

/**
 * Quote a SQL identifier (table/column name) for safe DuckDB use.
 *
 * Wraps `name` in double quotes and escapes embedded double quotes by
 * doubling them (`a"b` → `"a""b"`). Surrogate pairs and non-ASCII Unicode
 * pass through unchanged — DuckDB stores identifiers as UTF-8 text.
 *
 * Throws `SQLValidationError({ code: 'INVALID_IDENTIFIER' })` when:
 *  - `name` is the empty string (invalid SQL identifier), or
 *  - `name` contains an embedded NUL (`\0`) byte. NUL bytes truncate
 *    identifiers in some downstream tooling and have no legitimate use
 *    in a column or table name.
 *
 * Other ASCII control characters (`\x01`–`\x1f`, `\x7f`) are NOT stripped
 * here: DuckDB will reject them at parse time if it dislikes them, and
 * stripping silently would mask whichever upstream layer produced them.
 */
export function quoteIdentifier(name: string): string {
  if (name.length === 0) {
    throw new SQLValidationError('SQL identifier must not be empty', {
      code: 'INVALID_IDENTIFIER',
    });
  }
  if (name.includes('\0')) {
    throw new SQLValidationError('SQL identifier must not contain NUL bytes', {
      code: 'INVALID_IDENTIFIER',
    });
  }
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * A `Date` as ISO 8601 text that DuckDB reads, for a SQL literal or a filter
 * bound: its `toISOString()`, except that a year past 9999 loses the sign and
 * leading zeros `toISOString` gives it. DuckDB rejects `'+012000-01-01T…'`
 * (`invalid date field format`), and reads `'12000-01-01T00:00:00.000Z'`.
 * A year before 1 keeps its sign: `'-000043-03-15T00:00:00.000Z'` is 44 BC,
 * which DuckDB reads as `toISOString` writes it.
 */
export function dateToSQLLiteral(date: Date): string {
  return date.toISOString().replace(/^\+0*(?=\d{5})/, '');
}

/**
 * A finite number as a literal that DuckDB reads as that number.
 *
 * DuckDB types a plain fraction as a DECIMAL, and casts it to the type of the
 * column beside it. The cast to DOUBLE is exact up to 15 significant digits
 * and can be the neighbouring double past that, so `score <= 0.9998616592038773`
 * left out the row that holds just that. The cast to FLOAT can be off from 8
 * digits on, which a FLOAT's value has as JavaScript reads it: 0.7 comes back
 * as `0.699999988079071`. `e0` makes such a literal a DOUBLE, which is exact.
 *
 * Every other fraction stays plain, since a DOUBLE beside a column makes
 * DuckDB compare the column as DOUBLE. There a FLOAT 0.7 is not 0.7, and the
 * column's own cast can be off for a DECIMAL of more than 15 digits: the 1.14
 * in a `DECIMAL(38,18)` is found as `1.14` and missed as `1.14e0`.
 */
function formatNumber(value: number): string {
  const text = String(value);
  if (Number.isInteger(value) || text.includes('e')) return text;
  // String() writes no zeros after the last digit, and those before the first
  // one that is not zero do not count.
  const digits = text.replace(/^-?[0.]*/, '').replace('.', '').length;
  const misread = digits > 15 || (digits > 7 && Math.fround(value) === value);
  return misread ? `${text}e0` : text;
}

/**
 * Format a JS value as a SQL literal for splicing into a query string.
 *
 * Type handling:
 *  - `null` / `undefined` → `NULL`
 *  - `number` (finite)   → bare numeric literal (`42`, `-3.14`), with an
 *                          exponent when DuckDB would misread the fraction
 *                          (`0.9998616592038773e0`)
 *  - `number` (NaN/±∞)   → `NULL` (DuckDB has no NaN literal)
 *  - `bigint`            → bare numeric literal (`9223372036854775807`).
 *                          NOT quoted: BIGINT in DuckDB is numeric, and
 *                          quoting would force an implicit cast that is
 *                          fragile near the BIGINT range bounds.
 *  - `boolean`           → `TRUE` / `FALSE`
 *  - `Date`              → `'<ISO-8601>'`, single-quoted ISO string, a year
 *                          past 9999 without its `+` (`dateToSQLLiteral`)
 *  - everything else     → `'<String(value)>'` with single quotes doubled
 *
 * Identifier-quoting (column/table names) lives in `quoteIdentifier`; this
 * function is exclusively for value literals.
 */
export function formatSQLValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return 'NULL';
    }
    return formatNumber(value);
  }

  if (typeof value === 'bigint') {
    // BIGINT is numeric in DuckDB — emit the bare numeric literal so SQL
    // doesn't have to round-trip through a string cast.
    return String(value);
  }

  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }

  if (value instanceof Date) {
    return `'${dateToSQLLiteral(value)}'`;
  }

  // String - escape single quotes by doubling them
  const str = String(value);
  return `'${str.replace(/'/g, "''")}'`;
}

/**
 * Format a value as a VARCHAR literal, for a filter that compares a column's
 * DuckDB text (`valueType: 'text'`). A bare `42` or `TRUE` beside
 * `CAST(col AS VARCHAR)` would make DuckDB cast the text to a number or
 * boolean instead, a Conversion Error on any text that is not one. So every
 * value goes in as text: strings as they are, numbers and booleans by their
 * `String()` form, a `Date` by its ISO string. NULL stays `NULL`.
 */
function formatTextValue(value: unknown): string {
  if (value === null || value === undefined || typeof value === 'string' || value instanceof Date) {
    return formatSQLValue(value);
  }
  return formatSQLValue(String(value));
}

/**
 * The two sides of a set or not-set filter's `IN`: the quoted column and its
 * formatted values, or with `valueType: 'text'` the column's text and the
 * values as text. `includeNull` adds an `IS NULL` on the column itself either
 * way: a value's text is NULL exactly when the value is, so the plain test
 * says the same without the cast.
 */
function membershipOperands(
  column: string,
  filter: SetFilter | NotSetFilter,
): [target: string, list: string] {
  if (filter.valueType === 'text') {
    return [`CAST(${column} AS VARCHAR)`, filter.values.map(formatTextValue).join(', ')];
  }
  return [column, filter.values.map(formatSQLValue).join(', ')];
}

/**
 * Escape special LIKE characters (%, _, \) in a pattern string.
 * Uses backslash as the escape character.
 */
function escapeLikePattern(pattern: string): string {
  return pattern
    .replace(/\\/g, '\\\\') // \ → \\  (must be first)
    .replace(/%/g, '\\%') // % → \%
    .replace(/_/g, '\\_'); // _ → \_
}

/**
 * An annotated filter's predicate: the row's `__rowid__` is one of its base
 * table's annotated rows, of a severity the filter keeps. Inside the
 * subquery `"__rowid__"` binds to the helper table's own column. With no
 * table to read, or no severity to keep, it keeps no row: `FALSE`.
 */
function annotatedFilterSQL(filter: AnnotatedFilter): string {
  const { table } = filter;
  if (typeof table !== 'string' || table === '' || table.includes('\0')) return 'FALSE';
  const mask = annotatedFilterMask(filter);
  if (mask === 0) return 'FALSE';
  const rowid = quoteIdentifier(ROWID_COLUMN);
  const helper = quoteIdentifier(annotatedRowsTableName(table));
  const severities = mask === ALL_SEVERITIES_MASK ? '' : ` WHERE ("__mask__" & ${mask}) <> 0`;
  return `${rowid} IN (SELECT ${rowid} FROM ${helper}${severities})`;
}

/**
 * Convert a single filter to SQL WHERE clause fragment
 */
export function filterToSQL(filter: Filter): string {
  const column = quoteIdentifier(filter.column);

  switch (filter.type) {
    case 'range': {
      // Open-bound detection: Infinity/-Infinity are typeof 'number' and !isFinite,
      // while date/time string values are typeof 'string'. This correctly distinguishes
      // open bounds from actual values without needing a separate sentinel field.
      const minIsOpen = typeof filter.min === 'number' && !Number.isFinite(filter.min);
      const maxIsOpen = typeof filter.max === 'number' && !Number.isFinite(filter.max);
      const minOp = filter.minExclusive ? '>' : '>=';
      const maxOp = filter.maxInclusive ? '<=' : '<';

      // Interval values need INTERVAL prefix for DuckDB comparison
      const formatVal =
        filter.valueType === 'interval'
          ? (v: unknown) => `INTERVAL ${formatSQLValue(v)}`
          : formatSQLValue;
      // 'time' compares the time of day, a TIME WITH TIME ZONE's offset dropped
      const target = filter.valueType === 'time' ? `CAST(${column} AS TIME)` : column;

      if (minIsOpen && maxIsOpen) {
        return 'TRUE'; // No bounds — matches everything
      }
      if (minIsOpen) {
        // Open lower bound: only upper bound applies
        return `${target} ${maxOp} ${formatVal(filter.max)}`;
      }
      if (maxIsOpen) {
        // Open upper bound: only lower bound applies
        return `${target} ${minOp} ${formatVal(filter.min)}`;
      }
      // Both bounds finite
      const minVal = formatVal(filter.min);
      const maxVal = formatVal(filter.max);
      return `(${target} ${minOp} ${minVal} AND ${target} ${maxOp} ${maxVal})`;
    }

    case 'point': {
      if (filter.value === null || filter.value === undefined) {
        return `${column} IS NULL`;
      }
      if (filter.valueType === 'text') {
        return `CAST(${column} AS VARCHAR) = ${formatTextValue(filter.value)}`;
      }
      const val = formatSQLValue(filter.value);
      return `${column} = ${val}`;
    }

    case 'set': {
      if (filter.values.length === 0) {
        return filter.includeNull ? `${column} IS NULL` : 'FALSE';
      }
      const [target, list] = membershipOperands(column, filter);
      const inClause = `${target} IN (${list})`;
      if (filter.includeNull) {
        return `(${inClause} OR ${column} IS NULL)`;
      }
      return inClause;
    }

    case 'not-set': {
      if (filter.values.length === 0) {
        // Nothing excluded → matches everything (with or without nulls)
        return 'TRUE';
      }
      const [target, list] = membershipOperands(column, filter);
      const notIn = `${target} NOT IN (${list})`;
      if (filter.includeNull) {
        return `(${notIn} OR ${column} IS NULL)`;
      }
      return notIn;
    }

    case 'null': {
      return `${column} IS NULL`;
    }

    case 'not-null': {
      return `${column} IS NOT NULL`;
    }

    case 'pattern': {
      const castCol = `CAST(${column} AS VARCHAR)`;
      const escaped = escapeLikePattern(filter.pattern).replace(/'/g, "''");
      switch (filter.mode) {
        case 'contains':
          return `${castCol} ILIKE '%${escaped}%' ESCAPE '\\'`;
        case 'starts':
          return `${castCol} ILIKE '${escaped}%' ESCAPE '\\'`;
        case 'ends':
          return `${castCol} ILIKE '%${escaped}' ESCAPE '\\'`;
        case 'regex':
          // Pattern is interpreted as a DuckDB regex (RE2-based, linear-time).
          // Doubling single quotes is the only escape needed to keep the user
          // string inside the SQL string literal — RE2 handles its own metachars.
          return `regexp_matches(${castCol}, '${filter.pattern.replace(/'/g, "''")}')`;
      }
      return 'FALSE';
    }

    case 'raw-sql':
      // `filter.sql` is the user-typed predicate from `addRawSQLFilter` — see
      // the trust-boundary JSDoc on `Actions.addRawSQLFilter`. Spliced verbatim;
      // DuckDB validates parseability, host app owns semantic validation.
      return '(' + filter.sql + ')';

    case 'annotated':
      return annotatedFilterSQL(filter);

    default: {
      // Unknown filter type - fail closed (match nothing) to avoid exposing unfiltered data
      console.error(`Unknown filter type: ${(filter as Filter).type}`);
      return 'FALSE';
    }
  }
}

/**
 * Convert an array of filters to a SQL WHERE clause fragment.
 *
 * Returns the predicates `AND`-joined **without** surrounding parentheses
 * — callers must wrap the result in `WHERE (...)` (or equivalent) when
 * concatenating with other predicates so operator precedence stays correct.
 *
 * @example
 * const where = filtersToWhereClause(filters);
 * const sql = where
 *   ? `SELECT * FROM ${tableId} WHERE ${where}`
 *   : `SELECT * FROM ${tableId}`;
 *
 * @param filters - Array of filters to convert.
 * @param excludeColumn - Optional column name to exclude from the WHERE
 *   clause (used for crossfilter behavior). Raw-SQL and annotated filters
 *   are never excluded — their synthetic column keys never match real
 *   columns.
 * @returns SQL fragment (no WHERE keyword), or empty string if no filters.
 */
export function filtersToWhereClause(filters: Filter[], excludeColumn?: string): string {
  // Filter out excluded column if specified.
  // Raw SQL and annotated filters are never excluded — they are global
  // conditions that apply to all crossfilter views (their synthetic column
  // keys never match real columns).
  const applicableFilters = excludeColumn
    ? filters.filter(
        (f) => f.type === 'raw-sql' || f.type === 'annotated' || f.column !== excludeColumn,
      )
    : filters;

  if (applicableFilters.length === 0) {
    return '';
  }

  // Convert each filter to SQL and join with AND
  const clauses = applicableFilters.map(filterToSQL);
  return clauses.join(' AND ');
}
