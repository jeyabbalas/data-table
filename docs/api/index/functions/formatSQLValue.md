[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / formatSQLValue

# Function: formatSQLValue()

> **formatSQLValue**(`value`): `string`

Defined in: [filters/FilterSQL.ts:105](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterSQL.ts#L105)

Format a JS value as a SQL literal for splicing into a query string.

Type handling:
 - `null` / `undefined` → `NULL`
 - `number` (finite)   → bare numeric literal (`42`, `-3.14`), with an
                         exponent when DuckDB would misread the fraction
                         (`0.9998616592038773e0`)
 - `number` (NaN/±∞)   → `NULL` (DuckDB has no NaN literal)
 - `bigint`            → bare numeric literal (`9223372036854775807`).
                         NOT quoted: BIGINT in DuckDB is numeric, and
                         quoting would force an implicit cast that is
                         fragile near the BIGINT range bounds.
 - `boolean`           → `TRUE` / `FALSE`
 - `Date`              → `'<ISO-8601>'`, single-quoted ISO string, a year
                         past 9999 without its `+` (`dateToSQLLiteral`)
 - everything else     → `'<String(value)>'` with single quotes doubled

Identifier-quoting (column/table names) lives in `quoteIdentifier`; this
function is exclusively for value literals.

## Parameters

### value

`unknown`

## Returns

`string`
