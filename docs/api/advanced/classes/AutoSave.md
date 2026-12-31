[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / AutoSave

# Class: AutoSave

Defined in: [persistence/AutoSave.ts:98](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/AutoSave.ts#L98)

Listens to `TableState` mutations and writes a snapshot to the
[SessionStore](../../index/classes/SessionStore.md) on a debounced cadence so the table re-mounts in the
same state after a reload. Composed by the facade when `persistence: true`;
power users orchestrating their own state-store flow can construct one
directly.

## Constructors

### Constructor

> **new AutoSave**(`state`, `store`, `options?`): `AutoSave`

Defined in: [persistence/AutoSave.ts:147](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/AutoSave.ts#L147)

#### Parameters

##### state

[`TableState`](../interfaces/TableState.md)

##### store

[`SessionStore`](../../index/classes/SessionStore.md)

##### options?

[`AutoSaveOptions`](../interfaces/AutoSaveOptions.md) = `{}`

#### Returns

`AutoSave`

## Methods

### destroy()

> **destroy**(): `void`

Defined in: [persistence/AutoSave.ts:333](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/AutoSave.ts#L333)

Permanently disable auto-save and clean up.

#### Returns

`void`

***

### disable()

> **disable**(): `void`

Defined in: [persistence/AutoSave.ts:256](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/AutoSave.ts#L256)

Unsubscribe from all signals and flush any pending save.

#### Returns

`void`

***

### enable()

> **enable**(): `void`

Defined in: [persistence/AutoSave.ts:160](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/AutoSave.ts#L160)

Subscribe to all persistent state signals and begin auto-saving.

#### Returns

`void`

***

### flushPendingSave()

> **flushPendingSave**(): `void`

Defined in: [persistence/AutoSave.ts:314](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/persistence/AutoSave.ts#L314)

If a debounced save is pending, or an asynchronous one is under way,
save now, synchronously: the state they would write, and newer. Uses
SessionStore.saveSync() to enqueue the IDB write without yielding to the
microtask queue — critical during beforeunload/visibilitychange where an
async await may be skipped by the browser during page teardown, and a
save under way may not get to write its session record.

#### Returns

`void`
