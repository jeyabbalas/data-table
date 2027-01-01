[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / LoadDataOptions

# Interface: LoadDataOptions

Defined in: [core/Actions.ts:317](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/Actions.ts#L317)

Options for loading data

## Extends

- `DataLoaderOptions`

## Properties

### annotationStore?

> `optional` **annotationStore?**: [`AnnotationStore`](../classes/AnnotationStore.md)

Defined in: [core/Actions.ts:330](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/Actions.ts#L330)

If provided, restores saved annotations after loading

***

### format?

> `optional` **format?**: [`DataFormat`](../../index/type-aliases/DataFormat.md)

Defined in: [data/DataLoader.ts:28](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/DataLoader.ts#L28)

#### Inherited from

`DataLoaderOptions.format`

***

### onProgress?

> `optional` **onProgress?**: [`ProgressCallback`](../../index/type-aliases/ProgressCallback.md)

Defined in: [data/DataLoader.ts:35](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/DataLoader.ts#L35)

Called with each progress message the worker sends as the load runs.
The table emits them as `loadProgress`.

#### Inherited from

`DataLoaderOptions.onProgress`

***

### onWarning?

> `optional` **onWarning?**: (`warning`) => `void`

Defined in: [data/DataLoader.ts:41](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/DataLoader.ts#L41)

Called with each thing the app may want to know about a load that
succeeded, once the worker has loaded the data. The table emits them as
`warning` events.

#### Parameters

##### warning

[`LoadWarning`](../../index/interfaces/LoadWarning.md)

#### Returns

`void`

#### Inherited from

`DataLoaderOptions.onWarning`

***

### presetManager?

> `optional` **presetManager?**: [`FilterPresetManager`](../../index/classes/FilterPresetManager.md)

Defined in: [core/Actions.ts:321](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/Actions.ts#L321)

If provided, restores saved filter presets after loading

***

### sessionStore?

> `optional` **sessionStore?**: [`SessionStore`](../../index/classes/SessionStore.md)

Defined in: [core/Actions.ts:319](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/core/Actions.ts#L319)

If provided, restores saved session state after loading

***

### signal?

> `optional` **signal?**: `AbortSignal`

Defined in: [data/DataLoader.ts:50](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/DataLoader.ts#L50)

Aborts the load, which rejects with a `LoadError` whose code is
`LOAD_ABORTED`. A download stops at once; the worker finishes a load that
has reached it, and the data is then dropped. Either way the table is
left empty, as after a load that failed. A signal aborted before the call
leaves the table as it is, and one aborted once the data is in the table
does nothing.

#### Inherited from

`DataLoaderOptions.signal`

***

### sourceOptions?

> `optional` **sourceOptions?**: [`SourceOptions`](../../index/interfaces/SourceOptions.md)

Defined in: [data/DataLoader.ts:30](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/DataLoader.ts#L30)

How the source is read, per format; see [SourceOptions](../../index/interfaces/SourceOptions.md).

#### Inherited from

`DataLoaderOptions.sourceOptions`

***

### tableName?

> `optional` **tableName?**: `string`

Defined in: [data/DataLoader.ts:27](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/DataLoader.ts#L27)

#### Inherited from

`DataLoaderOptions.tableName`
