[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / HistogramData

# Interface: HistogramData

Defined in: [visualizations/histogram/HistogramData.ts:65](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L65)

Complete histogram data including bins and metadata.

The bins, `min`, `max`, `median` and `distinctCount` are of the column's
finite values: `NaN`, `Infinity` and `-Infinity`, which a FLOAT or DOUBLE
column can hold, have no place on the axis, and are counted in
`nonFiniteCount` instead. `total` counts every row.

## Properties

### bins

> **bins**: [`HistogramBin`](HistogramBin.md)[]

Defined in: [visualizations/histogram/HistogramData.ts:67](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L67)

Array of histogram bins sorted by x0

***

### distinctCount

> **distinctCount**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:90](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L90)

Count of distinct finite values

***

### isDiscrete

> **isDiscrete**: `boolean`

Defined in: [visualizations/histogram/HistogramData.ts:79](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L79)

True when using discrete binning (one bin per unique value, ≤ threshold)

***

### isSingleValue

> **isSingleValue**: `boolean`

Defined in: [visualizations/histogram/HistogramData.ts:77](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L77)

True when all finite values are identical (single value column)

***

### isWholeNumbers?

> `optional` **isWholeNumbers?**: `boolean`

Defined in: [visualizations/histogram/HistogramData.ts:86](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L86)

True when each bin holds the whole numbers from `x0` to `x1`, both
included, and as many of them as the other bins; the last one ends at
`max`. So for an integer column, or a DECIMAL without decimals, that is
not discrete.

***

### max

> **max**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:73](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L73)

Maximum finite value; `NaN` when there is none

***

### median

> **median**: `number` \| `null`

Defined in: [visualizations/histogram/HistogramData.ts:88](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L88)

Approximate median of the finite values

***

### min

> **min**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:71](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L71)

Minimum finite value; `NaN` when there is none

***

### nonFiniteCount?

> `optional` **nonFiniteCount?**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:96](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L96)

Count of `NaN`, `Infinity` and `-Infinity` values, which the bins leave
out. Always set by the built-in fetch; optional so that data built
elsewhere still type-checks.

***

### nullCount

> **nullCount**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:69](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L69)

Count of null values in the column

***

### total

> **total**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:75](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L75)

Total count of all values (including nulls and non-finite values)
