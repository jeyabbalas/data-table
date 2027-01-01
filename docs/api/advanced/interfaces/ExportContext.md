[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ExportContext

# Interface: ExportContext

Defined in: [export/ExportQuery.ts:27](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L27)

Bundles all state dependencies as plain values (not Signals)

## Properties

### bridge

> **bridge**: [`WorkerBridge`](../../index/classes/WorkerBridge.md)

Defined in: [export/ExportQuery.ts:28](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L28)

***

### columnOrder

> **columnOrder**: `string`[]

Defined in: [export/ExportQuery.ts:32](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L32)

***

### filters

> **filters**: [`Filter`](../../index/type-aliases/Filter.md)[]

Defined in: [export/ExportQuery.ts:29](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L29)

***

### schema

> **schema**: [`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]

Defined in: [export/ExportQuery.ts:37](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L37)

The table's columns. One marked `isDerived` says that the table is a
view of derived columns, whose rows a Parquet export has to sort.

***

### selectedRows

> **selectedRows**: `Set`\<`number`\>

Defined in: [export/ExportQuery.ts:31](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L31)

***

### sortColumns

> **sortColumns**: [`SortColumn`](../../index/interfaces/SortColumn.md)[]

Defined in: [export/ExportQuery.ts:30](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/export/ExportQuery.ts#L30)
