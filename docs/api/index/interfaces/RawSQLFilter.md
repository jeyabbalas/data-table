[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / RawSQLFilter

# Interface: RawSQLFilter

Defined in: [filters/FilterTypes.ts:184](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L184)

Raw-SQL `WHERE`-clause fragment filter. Spliced verbatim into the active
query — see the trust-boundary note on [RawSQLFilter.sql](#sql).

## Properties

### column

> **column**: `string`

Defined in: [filters/FilterTypes.ts:186](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L186)

***

### id

> **id**: `string`

Defined in: [filters/FilterTypes.ts:204](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L204)

***

### label?

> `optional` **label?**: `string`

Defined in: [filters/FilterTypes.ts:203](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L203)

Human-readable label for the filter chip. Widened to allow explicit
`undefined` so call sites that pass through an optional caller-supplied
label don't have to conditionally spread.

***

### sql

> **sql**: `string`

Defined in: [filters/FilterTypes.ts:197](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L197)

SQL WHERE-clause fragment (no `WHERE` keyword).

**Trust boundary.** Spliced verbatim into the query when filters are
evaluated. The library validates parseability via DuckDB
(`actions.validateSQLFilter`) but does not constrain semantics —
subqueries, UNIONs, and CTEs that DuckDB accepts will run with the
library's data access. Treat as trusted developer input; sanitise
at the host application layer if end users author the SQL.

***

### type

> **type**: `"raw-sql"`

Defined in: [filters/FilterTypes.ts:185](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L185)
