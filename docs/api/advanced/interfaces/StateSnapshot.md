[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / StateSnapshot

# Interface: StateSnapshot

Defined in: [core/UndoManager.ts:34](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L34)

A lightweight snapshot of user-manipulable table view state.

Unlike SessionSnapshot (used for persistence), StateSnapshot stores
values in their native signal formats (Filter[] not SerializedFilter[],
Map not Record) and omits metadata (version, timestamp, tableName,
derivedColumns). Snapshots are cheap — just reading and copying
signal values.

## Properties

### columnOrder

> **columnOrder**: `string`[]

Defined in: [core/UndoManager.ts:38](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L38)

***

### columnWidths

> **columnWidths**: `Map`\<`string`, `number`\>

Defined in: [core/UndoManager.ts:39](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L39)

***

### derivedColumns

> **derivedColumns**: [`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)[]

Defined in: [core/UndoManager.ts:42](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L42)

***

### filters

> **filters**: [`Filter`](../../index/type-aliases/Filter.md)[]

Defined in: [core/UndoManager.ts:35](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L35)

***

### hiddenColumnInfo

> **hiddenColumnInfo**: `Map`\<`string`, [`HiddenColumnInfo`](HiddenColumnInfo.md)\>

Defined in: [core/UndoManager.ts:41](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L41)

***

### pinnedColumns

> **pinnedColumns**: `string`[]

Defined in: [core/UndoManager.ts:40](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L40)

***

### sortColumns

> **sortColumns**: [`SortColumn`](../../index/interfaces/SortColumn.md)[]

Defined in: [core/UndoManager.ts:36](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L36)

***

### visibleColumns

> **visibleColumns**: `string`[]

Defined in: [core/UndoManager.ts:37](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/UndoManager.ts#L37)
