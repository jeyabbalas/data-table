[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / BaseColumnStats

# Interface: BaseColumnStats

Defined in: [statistics/ColumnStatsTypes.ts:18](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L18)

Base stats shared by all column types.
Answers: "How much data? Any quality issues?"

While a filter is active, all stats but `totalRows` are of the rows that
pass it, a type's minimum, median and maximum included.

## Extended by

- [`NumericColumnStats`](NumericColumnStats.md)
- [`CategoricalColumnStats`](CategoricalColumnStats.md)
- [`TemporalColumnStats`](TemporalColumnStats.md)
- [`TimeColumnStats`](TimeColumnStats.md)
- [`IntervalColumnStats`](IntervalColumnStats.md)
- [`NestedColumnStats`](NestedColumnStats.md)

## Properties

### filteredTotalRows

> **filteredTotalRows**: `number` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:26](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L26)

Total rows in filtered view, or null if no filter is active

***

### nonNullCount

> **nonNullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:22](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L22)

Count of non-null values in the (possibly filtered) column

***

### nullCount

> **nullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:24](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L24)

Count of null values in the (possibly filtered) column

***

### totalRows

> **totalRows**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:20](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L20)

Total row count (unfiltered when filteredTotalRows is set, otherwise current)
