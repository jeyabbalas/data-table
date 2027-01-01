[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / SerializedSetFilter

# Interface: SerializedSetFilter

Defined in: [persistence/types.ts:64](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L64)

JSON-safe form of [SetFilter](SetFilter.md); values pass through `serializeValue`.

## Properties

### column

> **column**: `string`

Defined in: [persistence/types.ts:66](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L66)

***

### includeNull?

> `optional` **includeNull?**: `boolean`

Defined in: [persistence/types.ts:68](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L68)

***

### type

> **type**: `"set"`

Defined in: [persistence/types.ts:65](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L65)

***

### values

> **values**: `unknown`[]

Defined in: [persistence/types.ts:67](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L67)

***

### valueType?

> `optional` **valueType?**: `"text"`

Defined in: [persistence/types.ts:70](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/types.ts#L70)

As [SetFilter.valueType](SetFilter.md#valuetype): `'text'` compares the column's DuckDB text.
