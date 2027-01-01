[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / DateHistogramBin

# Interface: DateHistogramBin

Defined in: [visualizations/histogram/DateHistogramData.ts:38](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L38)

A single date histogram bin with date range and count

## Properties

### binEnd

> **binEnd**: `Date`

Defined in: [visualizations/histogram/DateHistogramData.ts:42](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L42)

End of the bin (exclusive), where the next one starts

***

### binStart

> **binStart**: `Date`

Defined in: [visualizations/histogram/DateHistogramData.ts:40](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L40)

Start of the bin

***

### clockEnd?

> `optional` **clockEnd?**: `Date`

Defined in: [visualizations/histogram/DateHistogramData.ts:53](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L53)

What the clock shows at `binEnd`; set with `clockStart`.

***

### clockStart?

> `optional` **clockStart?**: `Date`

Defined in: [visualizations/histogram/DateHistogramData.ts:51](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L51)

What the clock shows at `binStart` in the session's time zone, in the UTC
fields of a `Date`, as the labels read one. For a TIMESTAMP WITH TIME ZONE
column, when the zone is not UTC: the bar that starts at
`2023-12-31T15:00Z` is January's in Tokyo.

***

### count

> **count**: `number`

Defined in: [visualizations/histogram/DateHistogramData.ts:44](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/DateHistogramData.ts#L44)

Number of values in this bin
