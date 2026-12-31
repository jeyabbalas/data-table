[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / FilterPresetManager

# Class: FilterPresetManager

Defined in: [filters/FilterPresets.ts:118](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L118)

In-memory store for named filter presets with JSON import / export. Pass
one to [createDataTable](../functions/createDataTable.md) via `presets: { manager }` to share preset
state across multiple tables on a page.

## Constructors

### Constructor

> **new FilterPresetManager**(): `FilterPresetManager`

Defined in: [filters/FilterPresets.ts:121](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L121)

#### Returns

`FilterPresetManager`

## Properties

### presets

> `readonly` **presets**: `Signal`\<[`FilterPreset`](../interfaces/FilterPreset.md)[]\>

Defined in: [filters/FilterPresets.ts:119](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L119)

## Methods

### delete()

> **delete**(`id`): `void`

Defined in: [filters/FilterPresets.ts:183](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L183)

Delete a preset by id.

#### Parameters

##### id

`string`

#### Returns

`void`

***

### exportToJSON()

> **exportToJSON**(): `string`

Defined in: [filters/FilterPresets.ts:234](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L234)

Export all presets as a JSON string. A `bigint` in a filter is written as
its digits, as text, which DuckDB reads as the column's own type.

#### Returns

`string`

***

### getPresets()

> **getPresets**(): [`FilterPreset`](../interfaces/FilterPreset.md)[]

Defined in: [filters/FilterPresets.ts:415](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L415)

Get all presets (convenience for non-reactive access).

#### Returns

[`FilterPreset`](../interfaces/FilterPreset.md)[]

***

### importFromJSON()

> **importFromJSON**(`json`): `object`

Defined in: [filters/FilterPresets.ts:250](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L250)

Import presets from a JSON string. Assigns new IDs to avoid collisions.
Returns the count of successfully imported presets and any validation errors.

#### Parameters

##### json

`string`

#### Returns

`object`

##### errors

> **errors**: `string`[]

##### imported

> **imported**: `number`

***

### load()

> **load**(`id`, `actions`): `void`

Defined in: [filters/FilterPresets.ts:172](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L172)

Load a preset by id: clears existing filters and applies the preset's
filters (and optionally sort state) in a single undo step.

#### Parameters

##### id

`string`

##### actions

[`StateActions`](../../advanced/classes/StateActions.md)

#### Returns

`void`

***

### loadPresets()

> **loadPresets**(`presets`): `void`

Defined in: [filters/FilterPresets.ts:408](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L408)

Replace all presets (used for session restore).

#### Parameters

##### presets

[`FilterPreset`](../interfaces/FilterPreset.md)[]

#### Returns

`void`

***

### rename()

> **rename**(`id`, `newName`): `void`

Defined in: [filters/FilterPresets.ts:197](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L197)

Rename a preset.

Throws `ConfigurationError({ code: 'PRESET_DUPLICATE_NAME' })` when
`newName` collides with another preset's name. Renaming a preset to its
own current name is a no-op. Empty / whitespace-only `newName` is also a
no-op.

#### Parameters

##### id

`string`

##### newName

`string`

#### Returns

`void`

***

### save()

> **save**(`name`, `filters`, `sortColumns?`, `description?`): [`FilterPreset`](../interfaces/FilterPreset.md)

Defined in: [filters/FilterPresets.ts:133](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L133)

Save current filters as a named preset.

Names are unique within a manager. Calling `save` with a name that
already exists throws `ConfigurationError({ code: 'PRESET_DUPLICATE_NAME' })`
— call `update(id, …)` to overwrite an existing preset, or pick a
different name.

#### Parameters

##### name

`string`

##### filters

[`Filter`](../type-aliases/Filter.md)[]

##### sortColumns?

[`SortColumn`](../interfaces/SortColumn.md)[]

##### description?

`string`

#### Returns

[`FilterPreset`](../interfaces/FilterPreset.md)

***

### update()

> **update**(`id`, `filters`): `void`

Defined in: [filters/FilterPresets.ts:220](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterPresets.ts#L220)

Update a preset's filters with the current set.

#### Parameters

##### id

`string`

##### filters

[`Filter`](../type-aliases/Filter.md)[]

#### Returns

`void`
