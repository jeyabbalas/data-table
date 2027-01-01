[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / TimeHistogramData

# Interface: TimeHistogramData

Defined in: [visualizations/histogram/TimeHistogramData.ts:51](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L51)

Complete time histogram data including bins and metadata

## Properties

### bins

> **bins**: [`TimeHistogramBin`](TimeHistogramBin.md)[]

Defined in: [visualizations/histogram/TimeHistogramData.ts:53](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L53)

Array of bins sorted by binStartSeconds

***

### interval

> **interval**: [`TimeInterval`](../type-aliases/TimeInterval.md)

Defined in: [visualizations/histogram/TimeHistogramData.ts:67](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L67)

Detected/used interval for binning

***

### isNumericBinning

> **isNumericBinning**: `boolean`

Defined in: [visualizations/histogram/TimeHistogramData.ts:73](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L73)

True when using numeric binning fallback (bins not aligned to time intervals)

***

### isSingleValue

> **isSingleValue**: `boolean`

Defined in: [visualizations/histogram/TimeHistogramData.ts:71](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L71)

True when all non-null values are identical

***

### maxSeconds

> **maxSeconds**: `number` \| `null`

Defined in: [visualizations/histogram/TimeHistogramData.ts:63](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L63)

Maximum non-null time in seconds from midnight; `24:00:00` is 86400.

***

### minSeconds

> **minSeconds**: `number` \| `null`

Defined in: [visualizations/histogram/TimeHistogramData.ts:61](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L61)

Minimum non-null time in seconds from midnight, as `EXTRACT(EPOCH …)`
gives it: a TIME WITH TIME ZONE's time of day as written, its offset
ignored.

***

### nullCount

> **nullCount**: `number`

Defined in: [visualizations/histogram/TimeHistogramData.ts:55](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L55)

Count of null values in the column

***

### step?

> `optional` **step?**: `number`

Defined in: [visualizations/histogram/TimeHistogramData.ts:69](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L69)

How many of `interval` each bar spans, when more than one: 2 hours

***

### total

> **total**: `number`

Defined in: [visualizations/histogram/TimeHistogramData.ts:65](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L65)

Total count of all values (including nulls)
