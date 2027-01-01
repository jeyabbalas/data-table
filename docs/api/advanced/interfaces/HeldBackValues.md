[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / HeldBackValues

# Interface: HeldBackValues

Defined in: [persistence/types.ts:201](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L201)

The part of an earlier session that was left out of this one because the
table's data had changed, and where it is kept. Data with the fingerprint
[data](#data) brings it back.

## Properties

### annotations

> **annotations**: `number`

Defined in: [persistence/types.ts:205](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L205)

How many annotations were held back with them.

***

### columns

> **columns**: `string`[]

Defined in: [persistence/types.ts:203](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L203)

The vector columns held back, and the expression columns that read them.

***

### copy?

> `optional` **copy?**: [`SessionSnapshot`](SessionSnapshot.md)

Defined in: [persistence/types.ts:213](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L213)

The earlier session itself, for a store of the app's own that keeps one record only.

***

### copyName?

> `optional` **copyName?**: `string`

Defined in: [persistence/types.ts:211](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L211)

The name the store has the earlier session under, whole, as a second record.

***

### data?

> `optional` **data?**: [`DataFingerprint`](DataFingerprint.md)

Defined in: [persistence/types.ts:209](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L209)

The fingerprint of that data. Absent for a session saved before sessions had one.

***

### rows

> **rows**: `number`

Defined in: [persistence/types.ts:207](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L207)

How many rows the data they belong to has.

***

### told?

> `optional` **told?**: `boolean`

Defined in: [persistence/types.ts:215](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L215)

Whether the `PERSISTENCE_DATA_CHANGED` warning has been given.
