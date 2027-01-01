[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / FilterPanel

# Class: FilterPanel

Defined in: [filters/FilterPanel.ts:82](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L82)

Floating panel that hosts the type-aware filter editor for a single
column. Composed by the facade lazily (one instance per
[TableContainer](TableContainer.md)); reach for it directly only when assembling a
bespoke container shell that reuses the built-in filter UX.

## Constructors

### Constructor

> **new FilterPanel**(`state`, `actions`, `options?`): `FilterPanel`

Defined in: [filters/FilterPanel.ts:104](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L104)

#### Parameters

##### state

[`TableState`](../interfaces/TableState.md)

##### actions

[`StateActions`](StateActions.md)

##### options?

[`FilterPanelOptions`](../interfaces/FilterPanelOptions.md) = `{}`

#### Returns

`FilterPanel`

## Methods

### close()

> **close**(): `void`

Defined in: [filters/FilterPanel.ts:318](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L318)

Close the panel

Note: close() does NOT destroy currentField. This is intentional:
it preserves user input so re-opening the same column shows previous values,
unless the column's filter has changed meanwhile, which is shown instead.
The field is destroyed when switching columns (open with different column)
or when the panel itself is destroyed.

#### Returns

`void`

***

### destroy()

> **destroy**(): `void`

Defined in: [filters/FilterPanel.ts:372](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L372)

Destroy and clean up

#### Returns

`void`

***

### getCurrentColumn()

> **getCurrentColumn**(): `string` \| `null`

Defined in: [filters/FilterPanel.ts:365](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L365)

Get the currently focused column (if panel is open)

#### Returns

`string` \| `null`

***

### getElement()

> **getElement**(): `HTMLElement`

Defined in: [filters/FilterPanel.ts:351](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L351)

Get the panel's DOM element

#### Returns

`HTMLElement`

***

### getIsOpen()

> **getIsOpen**(): `boolean`

Defined in: [filters/FilterPanel.ts:358](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L358)

Check if the panel is currently open

#### Returns

`boolean`

***

### open()

> **open**(`column`, `anchorElement`): `void`

Defined in: [filters/FilterPanel.ts:240](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L240)

Open the panel for the given column

#### Parameters

##### column

`string`

##### anchorElement

`HTMLElement`

#### Returns

`void`

***

### toggle()

> **toggle**(`column`, `anchorElement`): `void`

Defined in: [filters/FilterPanel.ts:229](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPanel.ts#L229)

Toggle the panel open/closed for the given column

#### Parameters

##### column

`string`

##### anchorElement

`HTMLElement`

#### Returns

`void`
