[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / DerivedColumnEditPanel

# Class: DerivedColumnEditPanel

Defined in: [derived/DerivedColumnEditPanel.ts:59](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L59)

Floating panel that hosts the rename / SQL-expression editor for an
existing derived column. Composed by the facade; reach for it directly
only when assembling a custom container shell.

## Constructors

### Constructor

> **new DerivedColumnEditPanel**(`state`, `actions`, `options?`): `DerivedColumnEditPanel`

Defined in: [derived/DerivedColumnEditPanel.ts:94](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L94)

#### Parameters

##### state

[`TableState`](../interfaces/TableState.md)

##### actions

[`StateActions`](StateActions.md)

##### options?

[`DerivedColumnEditPanelOptions`](../interfaces/DerivedColumnEditPanelOptions.md)

#### Returns

`DerivedColumnEditPanel`

## Methods

### close()

> **close**(): `void`

Defined in: [derived/DerivedColumnEditPanel.ts:537](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L537)

#### Returns

`void`

***

### destroy()

> **destroy**(): `void`

Defined in: [derived/DerivedColumnEditPanel.ts:770](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L770)

#### Returns

`void`

***

### getCurrentColumn()

> **getCurrentColumn**(): `string` \| `null`

Defined in: [derived/DerivedColumnEditPanel.ts:766](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L766)

#### Returns

`string` \| `null`

***

### getElement()

> **getElement**(): `HTMLElement`

Defined in: [derived/DerivedColumnEditPanel.ts:758](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L758)

#### Returns

`HTMLElement`

***

### getIsOpen()

> **getIsOpen**(): `boolean`

Defined in: [derived/DerivedColumnEditPanel.ts:762](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L762)

#### Returns

`boolean`

***

### open()

> **open**(`columnName`, `anchorElement`): `void`

Defined in: [derived/DerivedColumnEditPanel.ts:410](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L410)

#### Parameters

##### columnName

`string`

##### anchorElement

`HTMLElement`

#### Returns

`void`

***

### toggle()

> **toggle**(`columnName`, `anchorElement`): `void`

Defined in: [derived/DerivedColumnEditPanel.ts:402](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnEditPanel.ts#L402)

#### Parameters

##### columnName

`string`

##### anchorElement

`HTMLElement`

#### Returns

`void`
