[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ExportOptions

# Interface: ExportOptions

Defined in: [export/CSVExport.ts:56](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/CSVExport.ts#L56)

Options controlling CSV export behavior

## Properties

### columns

> **columns**: `string`[] \| `"all"`

Defined in: [export/CSVExport.ts:65](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/CSVExport.ts#L65)

Which columns to include: a list of names, in that order, or `'all'`,
every column but the system ones (`__rowid__`), those hidden in the grid
too. `state.visibleColumns.get()` lists what the grid shows, which the
export dialog writes.

***

### delimiter

> **delimiter**: `string`

Defined in: [export/CSVExport.ts:69](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/CSVExport.ts#L69)

Field delimiter character

***

### includeHeaders

> **includeHeaders**: `boolean`

Defined in: [export/CSVExport.ts:67](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/CSVExport.ts#L67)

Whether to include a header row

***

### nullValue

> **nullValue**: `string`

Defined in: [export/CSVExport.ts:71](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/CSVExport.ts#L71)

Text to write for NULL values, as it is: no apostrophe goes in front of a `-`

***

### scope

> **scope**: `"all"` \| `"filtered"` \| `"selected"`

Defined in: [export/CSVExport.ts:58](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/CSVExport.ts#L58)

Which rows to export
