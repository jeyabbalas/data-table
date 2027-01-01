[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / JSONExportOptions

# Interface: JSONExportOptions

Defined in: [export/JSONExport.ts:46](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/JSONExport.ts#L46)

Options controlling JSON export behavior

## Properties

### columns

> **columns**: `string`[] \| `"all"`

Defined in: [export/JSONExport.ts:55](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/JSONExport.ts#L55)

Which columns to include: a list of names, in that order, or `'all'`,
every column but the system ones (`__rowid__`), those hidden in the grid
too. `state.visibleColumns.get()` lists what the grid shows, which the
export dialog writes.

***

### format

> **format**: `"array"` \| `"ndjson"`

Defined in: [export/JSONExport.ts:57](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/JSONExport.ts#L57)

Output format: JSON array or newline-delimited JSON

***

### pretty

> **pretty**: `boolean`

Defined in: [export/JSONExport.ts:59](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/JSONExport.ts#L59)

Pretty-print the output (array format only)

***

### scope

> **scope**: `"all"` \| `"filtered"` \| `"selected"`

Defined in: [export/JSONExport.ts:48](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/JSONExport.ts#L48)

Which rows to export
