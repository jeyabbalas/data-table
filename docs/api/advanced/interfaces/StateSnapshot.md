[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / StateSnapshot

# Interface: StateSnapshot

Defined in: [core/UndoManager.ts:33](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L33)

A lightweight snapshot of user-manipulable table view state.

Unlike SessionSnapshot (used for persistence), StateSnapshot stores
values in their native signal formats (Filter[] not SerializedFilter[],
Map not Record) and omits metadata (version, timestamp, tableName,
derivedColumns). Snapshots are cheap — just reading and copying
signal values.

## Properties

### columnOrder

> **columnOrder**: `string`[]

Defined in: [core/UndoManager.ts:37](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L37)

***

### columnWidths

> **columnWidths**: `Map`\<`string`, `number`\>

Defined in: [core/UndoManager.ts:38](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L38)

***

### derivedColumns

> **derivedColumns**: [`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)[]

Defined in: [core/UndoManager.ts:41](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L41)

***

### filters

> **filters**: [`Filter`](../../index/type-aliases/Filter.md)[]

Defined in: [core/UndoManager.ts:34](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L34)

***

### hiddenColumnInfo

> **hiddenColumnInfo**: `Map`\<`string`, [`HiddenColumnInfo`](HiddenColumnInfo.md)\>

Defined in: [core/UndoManager.ts:40](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L40)

***

### pinnedColumns

> **pinnedColumns**: `string`[]

Defined in: [core/UndoManager.ts:39](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L39)

***

### sortColumns

> **sortColumns**: [`SortColumn`](../../index/interfaces/SortColumn.md)[]

Defined in: [core/UndoManager.ts:35](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L35)

***

### visibleColumns

> **visibleColumns**: `string`[]

Defined in: [core/UndoManager.ts:36](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/core/UndoManager.ts#L36)
