[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / SerializedRangeFilter

# Interface: SerializedRangeFilter

Defined in: [persistence/types.ts:40](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L40)

JSON-safe form of [RangeFilter](RangeFilter.md): any `Date` operand becomes a
[DateWrapper](DateWrapper.md). `JSON.stringify` writes the infinite bound of an open
end as `null`, which `deserializeFilter` reads as that open end.

## Properties

### column

> **column**: `string`

Defined in: [persistence/types.ts:42](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L42)

***

### max

> **max**: `string` \| `number` \| [`DateWrapper`](DateWrapper.md)

Defined in: [persistence/types.ts:44](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L44)

***

### maxInclusive?

> `optional` **maxInclusive?**: `boolean`

Defined in: [persistence/types.ts:45](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L45)

***

### min

> **min**: `string` \| `number` \| [`DateWrapper`](DateWrapper.md)

Defined in: [persistence/types.ts:43](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L43)

***

### minExclusive?

> `optional` **minExclusive?**: `boolean`

Defined in: [persistence/types.ts:46](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L46)

***

### type

> **type**: `"range"`

Defined in: [persistence/types.ts:41](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L41)

***

### valueType?

> `optional` **valueType?**: `"time"` \| `"interval"`

Defined in: [persistence/types.ts:51](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/types.ts#L51)

As [RangeFilter.valueType](RangeFilter.md#valuetype): `'interval'` bounds are INTERVAL
literals, and `'time'` compares the column's time of day.
