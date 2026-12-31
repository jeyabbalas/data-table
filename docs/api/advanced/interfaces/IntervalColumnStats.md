[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / IntervalColumnStats

# Interface: IntervalColumnStats

Defined in: [statistics/ColumnStatsTypes.ts:115](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L115)

Stats for interval columns.
Line 2: "min 2h · med 8h · max 48h"

## Extends

- [`BaseColumnStats`](BaseColumnStats.md)

## Properties

### filteredTotalRows

> **filteredTotalRows**: `number` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:26](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L26)

Total rows in filtered view, or null if no filter is active

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`filteredTotalRows`](BaseColumnStats.md#filteredtotalrows)

***

### kind

> **kind**: `"interval"`

Defined in: [statistics/ColumnStatsTypes.ts:116](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L116)

***

### maxDisplay

> **maxDisplay**: `string` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:120](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L120)

Pre-formatted maximum interval from DuckDB

***

### medianDisplay

> **medianDisplay**: `string` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:122](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L122)

Pre-formatted median interval from DuckDB

***

### minDisplay

> **minDisplay**: `string` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:118](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L118)

Pre-formatted minimum interval from DuckDB

***

### nonNullCount

> **nonNullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:22](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L22)

Count of non-null values in the (possibly filtered) column

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`nonNullCount`](BaseColumnStats.md#nonnullcount)

***

### nullCount

> **nullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:24](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L24)

Count of null values in the (possibly filtered) column

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`nullCount`](BaseColumnStats.md#nullcount)

***

### totalRows

> **totalRows**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:20](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/statistics/ColumnStatsTypes.ts#L20)

Total row count (unfiltered when filteredTotalRows is set, otherwise current)

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`totalRows`](BaseColumnStats.md#totalrows)
