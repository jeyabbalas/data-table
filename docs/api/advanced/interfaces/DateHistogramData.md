[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / DateHistogramData

# Interface: DateHistogramData

Defined in: [visualizations/histogram/DateHistogramData.ts:64](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L64)

Complete date histogram data including bins and metadata.

The bins, `min` and `max` are of the values the chart can place on its
axis. `infinity`, `-infinity` and dates more than about 270,000 years from
1970, which a JavaScript `Date` cannot hold, are counted in
`nonFiniteCount` instead. `total` counts every row.

## Properties

### bins

> **bins**: [`DateHistogramBin`](DateHistogramBin.md)[]

Defined in: [visualizations/histogram/DateHistogramData.ts:66](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L66)

Array of bins sorted by binStart

***

### interval

> **interval**: [`TimeInterval`](../type-aliases/TimeInterval.md)

Defined in: [visualizations/histogram/DateHistogramData.ts:76](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L76)

Detected/used interval for binning

***

### isNumericBinning

> **isNumericBinning**: `boolean`

Defined in: [visualizations/histogram/DateHistogramData.ts:82](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L82)

True when using numeric binning fallback (bins not aligned to calendar intervals)

***

### isSingleValue

> **isSingleValue**: `boolean`

Defined in: [visualizations/histogram/DateHistogramData.ts:80](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L80)

True when all the values the chart draws are identical (single timestamp)

***

### max

> **max**: `Date` \| `null`

Defined in: [visualizations/histogram/DateHistogramData.ts:72](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L72)

Maximum date the chart draws, or null when there is none

***

### min

> **min**: `Date` \| `null`

Defined in: [visualizations/histogram/DateHistogramData.ts:70](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L70)

Minimum date the chart draws, or null when there is none

***

### nonFiniteCount?

> `optional` **nonFiniteCount?**: `number`

Defined in: [visualizations/histogram/DateHistogramData.ts:88](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L88)

Count of `infinity`, `-infinity` and far-off dates, which the bins leave
out. Always set by the built-in fetch; optional so that data built
elsewhere still type-checks.

***

### nullCount

> **nullCount**: `number`

Defined in: [visualizations/histogram/DateHistogramData.ts:68](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L68)

Count of null values in the column

***

### step?

> `optional` **step?**: `number`

Defined in: [visualizations/histogram/DateHistogramData.ts:78](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L78)

How many of `interval` each bar spans, when more than one: 2 hours

***

### total

> **total**: `number`

Defined in: [visualizations/histogram/DateHistogramData.ts:74](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L74)

Total count of all values (including nulls and the values left out)
