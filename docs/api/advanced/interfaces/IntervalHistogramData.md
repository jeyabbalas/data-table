[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / IntervalHistogramData

# Interface: IntervalHistogramData

Defined in: [visualizations/histogram/IntervalHistogramData.ts:63](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L63)

Complete interval histogram data including bins and metadata

## Properties

### bins

> **bins**: [`IntervalHistogramBin`](IntervalHistogramBin.md)[]

Defined in: [visualizations/histogram/IntervalHistogramData.ts:65](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L65)

Array of bins sorted by binStartSeconds

***

### isSingleValue

> **isSingleValue**: `boolean`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:77](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L77)

True when all non-null values are identical

***

### maxSeconds

> **maxSeconds**: `number` \| `null`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:71](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L71)

Maximum non-null interval in total seconds

***

### medianSeconds

> **medianSeconds**: `number` \| `null`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:73](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L73)

Median non-null interval in total seconds

***

### minSeconds

> **minSeconds**: `number` \| `null`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:69](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L69)

Minimum non-null interval in total seconds

***

### nullCount

> **nullCount**: `number`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:67](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L67)

Count of null values in the column

***

### total

> **total**: `number`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:75](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L75)

Total count of all values (including nulls)
