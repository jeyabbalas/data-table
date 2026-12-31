[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / TemporalColumnStats

# Interface: TemporalColumnStats

Defined in: [statistics/ColumnStatsTypes.ts:83](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L83)

Stats for date and timestamp columns.
Line 2: "2020-01-01 – 2024-12-31", or the times of a range within one day,
"2024-05-01 08:00:00 – 17:26:06", then "· 2 non-finite" when the column
holds `infinity`, `-infinity` or a date a JavaScript `Date` cannot hold.

`min` and `max` are of the values the chart draws, as `toISOString`
writes them: a year before 1 or past 9999 with its sign and six digits,
`-000043-03-15T00:00:00.000Z` (44 BC) or `+012000-01-01T00:00:00.000Z`.
`nonNullCount` counts the values left out too.

## Extends

- [`BaseColumnStats`](BaseColumnStats.md)

## Properties

### filteredTotalRows

> **filteredTotalRows**: `number` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:26](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L26)

Total rows in filtered view, or null if no filter is active

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`filteredTotalRows`](BaseColumnStats.md#filteredtotalrows)

***

### kind

> **kind**: `"temporal"`

Defined in: [statistics/ColumnStatsTypes.ts:84](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L84)

***

### max

> **max**: `string` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:88](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L88)

Maximum date/timestamp the chart draws, as ISO string, or null if there is none

***

### min

> **min**: `string` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:86](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L86)

Minimum date/timestamp the chart draws, as ISO string, or null if there is none

***

### nonFiniteCount?

> `optional` **nonFiniteCount?**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:96](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L96)

Count of `infinity`, `-infinity` and dates more than about 270,000 years
from 1970, which a JavaScript `Date` cannot hold, in the (possibly
filtered) column. The chart leaves them out of its bars and of `min`
and `max`. Line 2 ends with it when above 0. Optional so that stats
built by a custom chart still type-check.

***

### nonNullCount

> **nonNullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:22](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L22)

Count of non-null values in the (possibly filtered) column

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`nonNullCount`](BaseColumnStats.md#nonnullcount)

***

### nullCount

> **nullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:24](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L24)

Count of null values in the (possibly filtered) column

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`nullCount`](BaseColumnStats.md#nullcount)

***

### totalRows

> **totalRows**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:20](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/statistics/ColumnStatsTypes.ts#L20)

Total row count (unfiltered when filteredTotalRows is set, otherwise current)

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`totalRows`](BaseColumnStats.md#totalrows)
