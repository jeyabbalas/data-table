[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ParquetExportOptions

# Interface: ParquetExportOptions

Defined in: [export/ParquetExport.ts:27](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ParquetExport.ts#L27)

Options controlling Parquet export behavior

## Properties

### columns

> **columns**: `string`[] \| `"all"`

Defined in: [export/ParquetExport.ts:36](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ParquetExport.ts#L36)

Which columns to include: a list of names, in that order, or `'all'`,
every column but the system ones (`__rowid__`), those hidden in the grid
too. `state.visibleColumns.get()` lists what the grid shows, which the
export dialog writes.

***

### scope

> **scope**: `"all"` \| `"filtered"` \| `"selected"`

Defined in: [export/ParquetExport.ts:29](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ParquetExport.ts#L29)

Which rows to export
