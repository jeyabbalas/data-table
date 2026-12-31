[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / PatternFilter

# Interface: PatternFilter

Defined in: [filters/FilterTypes.ts:175](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterTypes.ts#L175)

String-pattern filter on a categorical column. The [mode](#mode) value picks
the comparison: `contains` / `starts` / `ends` use case-insensitive
substring matching; `regex` runs the pattern through DuckDB's RE2 engine
(linear-time, ReDoS-resistant), and nowhere else: the page never runs it.
The `pattern` field is a literal user string; SQL escaping is handled
internally. The filter panel has DuckDB check a pattern before it applies
it; one added in code that DuckDB cannot read fails the table's queries.

## Properties

### column

> **column**: `string`

Defined in: [filters/FilterTypes.ts:177](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterTypes.ts#L177)

***

### mode

> **mode**: `"contains"` \| `"regex"` \| `"starts"` \| `"ends"`

Defined in: [filters/FilterTypes.ts:179](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterTypes.ts#L179)

***

### pattern

> **pattern**: `string`

Defined in: [filters/FilterTypes.ts:178](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterTypes.ts#L178)

***

### type

> **type**: `"pattern"`

Defined in: [filters/FilterTypes.ts:176](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterTypes.ts#L176)
