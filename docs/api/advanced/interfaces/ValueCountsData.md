[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ValueCountsData

# Interface: ValueCountsData

Defined in: [visualizations/valuecounts/ValueCountsData.ts:43](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/valuecounts/ValueCountsData.ts#L43)

Complete value counts data including segments and metadata

## Properties

### distinctCount

> **distinctCount**: `number`

Defined in: [visualizations/valuecounts/ValueCountsData.ts:49](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/valuecounts/ValueCountsData.ts#L49)

Total number of distinct non-null values

***

### isAllUnique

> **isAllUnique**: `boolean`

Defined in: [visualizations/valuecounts/ValueCountsData.ts:53](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/valuecounts/ValueCountsData.ts#L53)

True when every value is unique (no repeated values)

***

### nullCount

> **nullCount**: `number`

Defined in: [visualizations/valuecounts/ValueCountsData.ts:47](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/valuecounts/ValueCountsData.ts#L47)

Count of null values in the column

***

### segments

> **segments**: [`CategorySegment`](CategorySegment.md)[]

Defined in: [visualizations/valuecounts/ValueCountsData.ts:45](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/valuecounts/ValueCountsData.ts#L45)

Array of category segments (top N + "Other" if applicable)

***

### total

> **total**: `number`

Defined in: [visualizations/valuecounts/ValueCountsData.ts:51](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/valuecounts/ValueCountsData.ts#L51)

Total row count (including nulls)
