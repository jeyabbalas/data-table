[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / IntervalHistogramBin

# Interface: IntervalHistogramBin

Defined in: [visualizations/histogram/IntervalHistogramData.ts:43](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L43)

A single interval histogram bin with seconds-based ranges

## Properties

### binEndSeconds

> **binEndSeconds**: `number`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:47](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L47)

End of the bin in total seconds (exclusive)

***

### binStartSeconds

> **binStartSeconds**: `number`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:45](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L45)

Start of the bin in total seconds (inclusive)

***

### count

> **count**: `number`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:49](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L49)

Number of values in this bin

***

### maxValue?

> `optional` **maxValue?**: `string`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:57](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L57)

The bin's largest value as DuckDB writes it; set with [minValue](#minvalue).

***

### minValue?

> `optional` **minValue?**: `string`

Defined in: [visualizations/histogram/IntervalHistogramData.ts:55](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/IntervalHistogramData.ts#L55)

The bin's smallest value as DuckDB writes it (`400 days 07:30:00.000001`).
Set by the unfiltered fetch for a bin holding values: a brush filters from
the first such bin's smallest value to the last one's largest.
