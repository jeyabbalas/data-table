[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / FilterPresetManager

# Class: FilterPresetManager

Defined in: [filters/FilterPresets.ts:127](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L127)

In-memory store for named filter presets with JSON import / export. Pass
one to [createDataTable](../functions/createDataTable.md) via `presets: { manager }` to share preset
state across multiple tables on a page.

## Constructors

### Constructor

> **new FilterPresetManager**(): `FilterPresetManager`

Defined in: [filters/FilterPresets.ts:130](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L130)

#### Returns

`FilterPresetManager`

## Properties

### presets

> `readonly` **presets**: `Signal`\<[`FilterPreset`](../interfaces/FilterPreset.md)[]\>

Defined in: [filters/FilterPresets.ts:128](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L128)

## Methods

### delete()

> **delete**(`id`): `void`

Defined in: [filters/FilterPresets.ts:192](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L192)

Delete a preset by id.

#### Parameters

##### id

`string`

#### Returns

`void`

***

### exportToJSON()

> **exportToJSON**(): `string`

Defined in: [filters/FilterPresets.ts:243](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L243)

Export all presets as a JSON string. A `bigint` in a filter is written as
its digits, as text, which DuckDB reads as the column's own type.

#### Returns

`string`

***

### getPresets()

> **getPresets**(): [`FilterPreset`](../interfaces/FilterPreset.md)[]

Defined in: [filters/FilterPresets.ts:459](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L459)

Get all presets (convenience for non-reactive access).

#### Returns

[`FilterPreset`](../interfaces/FilterPreset.md)[]

***

### importFromJSON()

> **importFromJSON**(`json`, `options?`): `object`

Defined in: [filters/FilterPresets.ts:275](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L275)

Import presets from a JSON string. Assigns new IDs to avoid collisions.
Returns the count of successfully imported presets and any validation errors.

A preset that holds a raw SQL filter is refused as a whole, with a line in
`errors` that names it, and counted in `rawSQLRefused`, which is there only
when one was. The other presets of the file are imported. Without its SQL
filter alone, the preset would show more rows than its author meant.

**`allowRawSQL: true` imports it. That lets the file run code.** A preset
with raw SQL is a program, not data: once loaded, it can read every column
of every table on the bridge, run several statements, and send what it read
to any address the page may reach. Its chip shows the label its author
chose. Pass `true` only for JSON that your own users or your own server
wrote, never for a link or a file from someone else.

#### Parameters

##### json

`string`

##### options?

###### allowRawSQL?

`boolean`

#### Returns

`object`

##### errors

> **errors**: `string`[]

##### imported

> **imported**: `number`

##### rawSQLRefused?

> `optional` **rawSQLRefused?**: `number`

#### Example

```ts
const { imported, errors, rawSQLRefused = 0 } = manager.importFromJSON(json);
if (rawSQLRefused > 0) console.warn('Holds SQL, not imported:', errors);
```

***

### load()

> **load**(`id`, `actions`): `void`

Defined in: [filters/FilterPresets.ts:181](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L181)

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

Defined in: [filters/FilterPresets.ts:452](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L452)

Replace all presets (used for session restore).

Checks nothing, raw SQL filters included, so give it only a list your own
app or server wrote. Everything else goes through
[FilterPresetManager.importFromJSON](#importfromjson).

#### Parameters

##### presets

[`FilterPreset`](../interfaces/FilterPreset.md)[]

#### Returns

`void`

***

### rename()

> **rename**(`id`, `newName`): `void`

Defined in: [filters/FilterPresets.ts:206](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L206)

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

Defined in: [filters/FilterPresets.ts:142](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L142)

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

Defined in: [filters/FilterPresets.ts:229](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterPresets.ts#L229)

Update a preset's filters with the current set.

#### Parameters

##### id

`string`

##### filters

[`Filter`](../type-aliases/Filter.md)[]

#### Returns

`void`
