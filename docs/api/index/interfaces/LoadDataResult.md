[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / LoadDataResult

# Interface: LoadDataResult

Defined in: [data/WorkerBridge.ts:55](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L55)

Outcome of a successful [WorkerBridge.loadData](../classes/WorkerBridge.md#loaddata): the DuckDB table
name, the row count, the column-name list, and the resolved schema.
Internally maps to the public `loadComplete` event payload.

## Properties

### columns

> **columns**: `string`[]

Defined in: [data/WorkerBridge.ts:58](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L58)

***

### rowCount

> **rowCount**: `number`

Defined in: [data/WorkerBridge.ts:57](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L57)

***

### schema

> **schema**: [`ColumnSchema`](ColumnSchema.md)[]

Defined in: [data/WorkerBridge.ts:59](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L59)

***

### tableName

> **tableName**: `string`

Defined in: [data/WorkerBridge.ts:56](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L56)

***

### warnings?

> `optional` **warnings?**: [`LoadWarning`](LoadWarning.md)[]

Defined in: [data/WorkerBridge.ts:61](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L61)

What the app may want to know about the load, if anything.
