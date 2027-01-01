[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / HistogramBin

# Interface: HistogramBin

Defined in: [visualizations/histogram/HistogramData.ts:34](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L34)

A single histogram bin with range and count

## Properties

### count

> **count**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:43](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L43)

Number of values in this bin

***

### maxValue?

> `optional` **maxValue?**: `string` \| `number`

Defined in: [visualizations/histogram/HistogramData.ts:54](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L54)

The greatest value of the bin, which its filter takes in, when `x1` does
not say it exactly.

***

### minValue?

> `optional` **minValue?**: `string` \| `number`

Defined in: [visualizations/histogram/HistogramData.ts:49](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L49)

The least value of the bin, for its filter, when `x0` rounds it: the
digits of a whole number past 2^53, or of a DECIMAL of more than 15
digits, as text.

***

### x0

> **x0**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:36](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L36)

Lower bound of the bin (inclusive)

***

### x1

> **x1**: `number`

Defined in: [visualizations/histogram/HistogramData.ts:41](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/HistogramData.ts#L41)

Upper bound of the bin: exclusive, except for the last bin and where the
data `isWholeNumbers`, whose bins end at the last number they hold
