[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / DataFingerprint

# Interface: DataFingerprint

Defined in: [persistence/types.ts:182](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L182)

What tells whether a table's data is the data its session was saved with:
vector columns, and annotations of rows and cells, go by row number, and
belong to no other rows.

## Properties

### columns

> **columns**: `object`[]

Defined in: [persistence/types.ts:191](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L191)

The data's columns, `__rowid__` among them, each with its DuckDB type.

#### name

> **name**: `string`

#### type

> **type**: `string`

***

### duckdb

> **duckdb**: `string`

Defined in: [persistence/types.ts:187](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L187)

The DuckDB version that made [hash](#hash). Another version's may differ
for the same data, and is not compared.

***

### hash

> **hash**: `string`

Defined in: [persistence/types.ts:193](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L193)

A 64-bit hash of every value with its row number, as text.

***

### rows

> **rows**: `number`

Defined in: [persistence/types.ts:189](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L189)

How many rows the data has.
