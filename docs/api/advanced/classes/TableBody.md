[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / TableBody

# Class: TableBody

Defined in: [table/TableBody.ts:281](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L281)

TableBody renders data rows using virtual scrolling.

## Example

```typescript
const body = new TableBody(container, state, bridge, actions);
await body.initialize();

// Later, clean up
body.destroy();
```

## Constructors

### Constructor

> **new TableBody**(`container`, `state`, `bridge`, `actions?`, `options?`): `TableBody`

Defined in: [table/TableBody.ts:449](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L449)

#### Parameters

##### container

`HTMLElement`

##### state

[`TableState`](../interfaces/TableState.md)

##### bridge

[`WorkerBridge`](../../index/classes/WorkerBridge.md)

##### actions?

[`StateActions`](StateActions.md)

##### options?

[`TableBodyOptions`](../interfaces/TableBodyOptions.md) = `{}`

#### Returns

`TableBody`

## Methods

### destroy()

> **destroy**(): `void`

Defined in: [table/TableBody.ts:2961](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2961)

Destroy the table body and clean up resources

#### Returns

`void`

***

### getInspectTarget()

> **getInspectTarget**(`row`, `column`): \{ `cell`: `HTMLElement`; `rowId`: `number` \| `bigint`; \} \| `null`

Defined in: [table/TableBody.ts:2804](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2804)

What the value inspector needs to open on the cell at `row` (0-based, in
the table as sorted and filtered) and `column`: the row's `__rowid__`,
which the inspector reads the value by, and the cell's element, which it
opens beside.

`null` when there is nothing to inspect there: a column that is not
nested or JSON, a NULL, a row not fetched or not rendered, a cell still
waiting for its value.

#### Parameters

##### row

`number`

##### column

`string`

#### Returns

\{ `cell`: `HTMLElement`; `rowId`: `number` \| `bigint`; \} \| `null`

#### Example

```typescript
const target = body.getInspectTarget(12, 'tags');
if (target) inspector.open({ rowId: target.rowId, anchor: target.cell, ... });
```

***

### getVirtualScroller()

> **getVirtualScroller**(): [`VirtualScroller`](VirtualScroller.md)

Defined in: [table/TableBody.ts:2762](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2762)

Get the virtual scroller instance

#### Returns

[`VirtualScroller`](VirtualScroller.md)

***

### getVisibleRange()

> **getVisibleRange**(): [`VisibleRange`](../interfaces/VisibleRange.md)

Defined in: [table/TableBody.ts:2769](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2769)

Get current visible range

#### Returns

[`VisibleRange`](../interfaces/VisibleRange.md)

***

### initialize()

> **initialize**(): `Promise`\<`void`\>

Defined in: [table/TableBody.ts:519](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L519)

Initialize the table body

Sets up virtual scroller, subscribes to state changes, and performs
initial render.

#### Returns

`Promise`\<`void`\>

***

### inspectState()

> **inspectState**(`row`, `column`): `"ready"` \| `"loading"` \| `"none"`

Defined in: [table/TableBody.ts:2836](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2836)

Whether the value inspector has a value to open at a body cell:
`'ready'` when [getInspectTarget](#getinspecttarget) finds one; `'loading'` while the
cell could still hold one, its row or its column's data not fetched yet,
or the row not rendered; `'none'` when there is nothing to inspect, as
for a column that is not nested or JSON, a NULL, or a row past the end.

#### Parameters

##### row

`number`

##### column

`string`

#### Returns

`"ready"` \| `"loading"` \| `"none"`

#### Example

```typescript
if (body.inspectState(12, 'tags') === 'loading') pending = { row: 12, column: 'tags' };
```

***

### isDestroyed()

> **isDestroyed**(): `boolean`

Defined in: [table/TableBody.ts:2932](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2932)

Check if the table body has been destroyed

#### Returns

`boolean`

***

### refresh()

> **refresh**(): `void`

Defined in: [table/TableBody.ts:2776](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2776)

Force a refresh of the table body

#### Returns

`void`

***

### scrollToRow()

> **scrollToRow**(`index`, `align?`): `void`

Defined in: [table/TableBody.ts:2784](https://github.com/jeyabbalas/data-table/blob/d8e5fda03e76c63be5aaf6d416d280949ef049d8/src/table/TableBody.ts#L2784)

Scroll to a specific row

#### Parameters

##### index

`number`

##### align?

`"start"` \| `"center"` \| `"end"` = `'start'`

#### Returns

`void`
