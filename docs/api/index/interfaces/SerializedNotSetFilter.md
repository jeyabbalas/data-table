[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / SerializedNotSetFilter

# Interface: SerializedNotSetFilter

Defined in: [persistence/types.ts:74](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L74)

JSON-safe form of [NotSetFilter](NotSetFilter.md); values pass through `serializeValue`.

## Properties

### column

> **column**: `string`

Defined in: [persistence/types.ts:76](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L76)

***

### includeNull?

> `optional` **includeNull?**: `boolean`

Defined in: [persistence/types.ts:78](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L78)

***

### type

> **type**: `"not-set"`

Defined in: [persistence/types.ts:75](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L75)

***

### values

> **values**: `unknown`[]

Defined in: [persistence/types.ts:77](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L77)

***

### valueType?

> `optional` **valueType?**: `"text"`

Defined in: [persistence/types.ts:80](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L80)

As [NotSetFilter.valueType](NotSetFilter.md#valuetype): `'text'` compares the column's DuckDB text.
