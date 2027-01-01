[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / SQLFilterModal

# Class: SQLFilterModal

Defined in: [filters/SQLFilterModal.ts:53](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L53)

Modal dialog that hosts the raw-SQL `WHERE`-clause filter editor backed
by a CodeMirror editor (DuckDB grammar + autocompletion). On Apply, emits
a [RawSQLFilter](../../index/interfaces/RawSQLFilter.md). Treat user-authored SQL as trusted developer input
— see the trust-boundary note on `RawSQLFilter.sql`.

## Constructors

### Constructor

> **new SQLFilterModal**(`state`, `actions`, `options?`): `SQLFilterModal`

Defined in: [filters/SQLFilterModal.ts:87](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L87)

#### Parameters

##### state

[`TableState`](../interfaces/TableState.md)

##### actions

[`StateActions`](StateActions.md)

##### options?

[`SQLFilterModalOptions`](../interfaces/SQLFilterModalOptions.md)

#### Returns

`SQLFilterModal`

## Methods

### close()

> **close**(): `void`

Defined in: [filters/SQLFilterModal.ts:554](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L554)

#### Returns

`void`

***

### destroy()

> **destroy**(): `void`

Defined in: [filters/SQLFilterModal.ts:597](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L597)

#### Returns

`void`

***

### getElement()

> **getElement**(): `HTMLElement`

Defined in: [filters/SQLFilterModal.ts:589](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L589)

#### Returns

`HTMLElement`

***

### getIsOpen()

> **getIsOpen**(): `boolean`

Defined in: [filters/SQLFilterModal.ts:593](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L593)

#### Returns

`boolean`

***

### open()

> **open**(): `void`

Defined in: [filters/SQLFilterModal.ts:467](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L467)

Open the modal in create mode (empty fields)

#### Returns

`void`

***

### openForEdit()

> **openForEdit**(`filterId`, `returnFocus?`): `void`

Defined in: [filters/SQLFilterModal.ts:487](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/SQLFilterModal.ts#L487)

Open the modal in edit mode (pre-populated from existing SQL filter)

#### Parameters

##### filterId

`string`

The raw-SQL filter to edit.

##### returnFocus?

`HTMLElement`

Where focus goes when the modal closes, in place of
  the element focused when it opened. Pass one that outlives the edit:
  updating or removing the filter rebuilds the filter bar's chips.

#### Returns

`void`
