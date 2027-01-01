[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / AutoSaveOptions

# Interface: AutoSaveOptions

Defined in: [persistence/AutoSave.ts:48](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/AutoSave.ts#L48)

Construction options for [AutoSave](../classes/AutoSave.md). Most fields are optional and
default to sensible values matching the facade's wiring.

## Properties

### annotationStore?

> `optional` **annotationStore?**: [`AnnotationStore`](../classes/AnnotationStore.md)

Defined in: [persistence/AutoSave.ts:52](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/AutoSave.ts#L52)

***

### debounceMs?

> `optional` **debounceMs?**: `number`

Defined in: [persistence/AutoSave.ts:49](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/AutoSave.ts#L49)

***

### onError?

> `optional` **onError?**: (`error`) => `void`

Defined in: [persistence/AutoSave.ts:69](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/AutoSave.ts#L69)

Invoked when a snapshot save fails (e.g., IndexedDB quota exceeded,
transaction aborted). If omitted, save failures are swallowed —
the facade wires this to emit an `error` event with `source: 'persistence'`.

A quota error stops the saves until the next `enable()`. A session record
past the size the browser takes in one value (133,169,152 bytes in
Chromium), as a vector column of some ten million values makes it, is
reported once too, and tried again once the derived columns have changed
or the undo steps were cleared.

A quota error on the table's annotations record alone
(`details.record: 'annotations'`), or a second failed write of that
record in a row, is reported once and stops only the annotations: the
session keeps saving without them.

#### Parameters

##### error

[`PersistenceError`](../../index/classes/PersistenceError.md)

#### Returns

`void`

***

### presetManager?

> `optional` **presetManager?**: [`FilterPresetManager`](../../index/classes/FilterPresetManager.md)

Defined in: [persistence/AutoSave.ts:51](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/AutoSave.ts#L51)

***

### undoManager?

> `optional` **undoManager?**: [`UndoManager`](../classes/UndoManager.md)

Defined in: [persistence/AutoSave.ts:50](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/persistence/AutoSave.ts#L50)
