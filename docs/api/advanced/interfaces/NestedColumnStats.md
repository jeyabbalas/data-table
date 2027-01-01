[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / NestedColumnStats

# Interface: NestedColumnStats

Defined in: [statistics/ColumnStatsTypes.ts:145](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L145)

Stats for nested columns: LIST, ARRAY, STRUCT, MAP, UNION and VARIANT
(`DataType` `'nested'`). Their values are not grouped or ranged, so
beyond the row and null counts the stats say what the values are: line 2
is the column's type outline, e.g. `x double · y double · tier varchar`.

## Example

```ts
import type { NestedColumnStats } from '@jeyabbalas/data-table/advanced';

const stats: NestedColumnStats = {
  kind: 'nested',
  totalRows: 1000,
  nonNullCount: 990,
  nullCount: 10,
  filteredTotalRows: null,
  outline: 'x double · y double · tier varchar',
};
```

## Extends

- [`BaseColumnStats`](BaseColumnStats.md)

## Properties

### filteredTotalRows

> **filteredTotalRows**: `number` \| `null`

Defined in: [statistics/ColumnStatsTypes.ts:26](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L26)

Total rows in filtered view, or null if no filter is active

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`filteredTotalRows`](BaseColumnStats.md#filteredtotalrows)

***

### kind

> **kind**: `"nested"`

Defined in: [statistics/ColumnStatsTypes.ts:146](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L146)

***

### nonNullCount

> **nonNullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:22](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L22)

Count of non-null values in the (possibly filtered) column

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`nonNullCount`](BaseColumnStats.md#nonnullcount)

***

### nullCount

> **nullCount**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:24](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L24)

Count of null values in the (possibly filtered) column

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`nullCount`](BaseColumnStats.md#nullcount)

***

### outline

> **outline**: `string`

Defined in: [statistics/ColumnStatsTypes.ts:153](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L153)

The column's type in one line, as the stats line shows it: a struct's
fields with their types (`x double · y double · tier varchar`), a list's
element type (`[integer]`), a map's (`{varchar → integer}`). Field names
come from the data file: escape it before writing it as HTML.

***

### totalRows

> **totalRows**: `number`

Defined in: [statistics/ColumnStatsTypes.ts:20](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/statistics/ColumnStatsTypes.ts#L20)

Total row count (unfiltered when filteredTotalRows is set, otherwise current)

#### Inherited from

[`BaseColumnStats`](BaseColumnStats.md).[`totalRows`](BaseColumnStats.md#totalrows)
