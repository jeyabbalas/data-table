[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ExportContext

# Interface: ExportContext

Defined in: [export/ExportQuery.ts:22](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L22)

Bundles all state dependencies as plain values (not Signals)

## Properties

### bridge

> **bridge**: [`WorkerBridge`](../../index/classes/WorkerBridge.md)

Defined in: [export/ExportQuery.ts:23](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L23)

***

### columnOrder

> **columnOrder**: `string`[]

Defined in: [export/ExportQuery.ts:27](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L27)

***

### filters

> **filters**: [`Filter`](../../index/type-aliases/Filter.md)[]

Defined in: [export/ExportQuery.ts:24](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L24)

***

### schema

> **schema**: [`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]

Defined in: [export/ExportQuery.ts:32](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L32)

The table's columns. One marked `isDerived` says that the table is a
view of derived columns, whose rows a Parquet export has to sort.

***

### selectedRows

> **selectedRows**: `Set`\<`number`\>

Defined in: [export/ExportQuery.ts:26](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L26)

***

### sortColumns

> **sortColumns**: [`SortColumn`](../../index/interfaces/SortColumn.md)[]

Defined in: [export/ExportQuery.ts:25](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/export/ExportQuery.ts#L25)
