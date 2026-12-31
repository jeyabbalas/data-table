[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / FilterPresetPanel

# Class: FilterPresetPanel

Defined in: [filters/FilterPresetPanel.ts:45](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L45)

Floating panel that hosts the save / load / import / export UI for filter
presets. Composed by the facade when `presets` is enabled; reach for it
directly to embed the preset list inside a custom shell.

## Constructors

### Constructor

> **new FilterPresetPanel**(`presetManager`, `state`, `actions`, `options?`): `FilterPresetPanel`

Defined in: [filters/FilterPresetPanel.ts:67](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L67)

#### Parameters

##### presetManager

[`FilterPresetManager`](../../index/classes/FilterPresetManager.md)

##### state

[`TableState`](../interfaces/TableState.md)

##### actions

[`StateActions`](StateActions.md)

##### options?

[`FilterPresetPanelOptions`](../interfaces/FilterPresetPanelOptions.md)

#### Returns

`FilterPresetPanel`

## Methods

### close()

> **close**(): `void`

Defined in: [filters/FilterPresetPanel.ts:284](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L284)

#### Returns

`void`

***

### destroy()

> **destroy**(): `void`

Defined in: [filters/FilterPresetPanel.ts:600](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L600)

#### Returns

`void`

***

### getElement()

> **getElement**(): `HTMLElement`

Defined in: [filters/FilterPresetPanel.ts:592](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L592)

#### Returns

`HTMLElement`

***

### getIsOpen()

> **getIsOpen**(): `boolean`

Defined in: [filters/FilterPresetPanel.ts:596](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L596)

#### Returns

`boolean`

***

### open()

> **open**(`anchorElement`): `void`

Defined in: [filters/FilterPresetPanel.ts:262](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L262)

#### Parameters

##### anchorElement

`HTMLElement`

#### Returns

`void`

***

### toggle()

> **toggle**(`anchorElement`): `void`

Defined in: [filters/FilterPresetPanel.ts:254](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L254)

#### Parameters

##### anchorElement

`HTMLElement`

#### Returns

`void`
