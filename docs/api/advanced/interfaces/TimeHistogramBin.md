[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / TimeHistogramBin

# Interface: TimeHistogramBin

Defined in: [visualizations/histogram/TimeHistogramData.ts:36](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L36)

A single time histogram bin with second ranges and count

## Properties

### binEndSeconds

> **binEndSeconds**: `number`

Defined in: [visualizations/histogram/TimeHistogramData.ts:43](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L43)

End of the bin in seconds from midnight (exclusive). A bar ending at
86400 holds `24:00:00` too.

***

### binStartSeconds

> **binStartSeconds**: `number`

Defined in: [visualizations/histogram/TimeHistogramData.ts:38](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L38)

Start of the bin in seconds from midnight

***

### count

> **count**: `number`

Defined in: [visualizations/histogram/TimeHistogramData.ts:45](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/histogram/TimeHistogramData.ts#L45)

Number of values in this bin
