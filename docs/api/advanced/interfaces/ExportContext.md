[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ExportContext

# Interface: ExportContext

Defined in: [export/ExportQuery.ts:23](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L23)

Bundles all state dependencies as plain values (not Signals)

## Properties

### bridge

> **bridge**: [`WorkerBridge`](../../index/classes/WorkerBridge.md)

Defined in: [export/ExportQuery.ts:24](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L24)

***

### columnOrder

> **columnOrder**: `string`[]

Defined in: [export/ExportQuery.ts:28](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L28)

***

### filters

> **filters**: [`Filter`](../../index/type-aliases/Filter.md)[]

Defined in: [export/ExportQuery.ts:25](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L25)

***

### schema

> **schema**: [`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]

Defined in: [export/ExportQuery.ts:33](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L33)

The table's columns. One marked `isDerived` says that the table is a
view of derived columns, whose rows a Parquet export has to sort.

***

### selectedRows

> **selectedRows**: `Set`\<`number`\>

Defined in: [export/ExportQuery.ts:27](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L27)

***

### sortColumns

> **sortColumns**: [`SortColumn`](../../index/interfaces/SortColumn.md)[]

Defined in: [export/ExportQuery.ts:26](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportQuery.ts#L26)
