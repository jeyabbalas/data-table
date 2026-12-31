[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / deserializeFilter

# Function: deserializeFilter()

> **deserializeFilter**(`filter`): [`Filter`](../type-aliases/Filter.md) \| `null`

Defined in: [persistence/SessionStore.ts:152](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/SessionStore.ts#L152)

Convert a serialized filter back to a live Filter with Date objects restored.
 A range bound that JSON made `null` is an open end again: `-Infinity` for
 `min`, `Infinity` for `max`. Returns null for unknown filter types (e.g.
 from a newer library version or corrupted data) — callers must filter out
 nulls.

## Parameters

### filter

[`SerializedFilter`](../type-aliases/SerializedFilter.md)

## Returns

[`Filter`](../type-aliases/Filter.md) \| `null`
