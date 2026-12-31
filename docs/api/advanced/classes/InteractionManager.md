[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / InteractionManager

# Class: InteractionManager

Defined in: [visualizations/InteractionManager.ts:79](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L79)

LIFO interaction stack for per-column brush / selection state across all
mounted visualizations. Listens on the document so pressing Escape clears
the most recent interaction: with focus in the table the manager was made
for, that table's; with focus in no table, the most recent on the page. An
Escape that something has used (`defaultPrevented`), or that belongs to a
dialog the table is not in, clears nothing. Composed by the facade; reach
for it directly only when wiring custom visualization shells.

## Constructors

### Constructor

> **new InteractionManager**(`root?`): `InteractionManager`

Defined in: [visualizations/InteractionManager.ts:92](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L92)

#### Parameters

##### root?

`HTMLElement`

The element that holds the table and its charts. Without it
the manager cannot tell focus in its own table, or a dialog around it,
from others, and answers each Escape that no table with focus takes.

#### Returns

`InteractionManager`

## Accessors

### size

#### Get Signature

> **get** **size**(): `number`

Defined in: [visualizations/InteractionManager.ts:228](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L228)

Get the number of active interactions

##### Returns

`number`

## Methods

### clear()

> **clear**(): `void`

Defined in: [visualizations/InteractionManager.ts:233](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L233)

Clear all interactions from the stack (does not clear the visualizations)

#### Returns

`void`

***

### clearColumn()

> **clearColumn**(`columnName`): `void`

Defined in: [visualizations/InteractionManager.ts:187](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L187)

Clear and remove all interactions for a given column.
Unlike removeColumn(), this also calls clearBrush/clearSelection on the visualization.

#### Parameters

##### columnName

`string`

#### Returns

`void`

***

### clearLast()

> **clearLast**(): `boolean`

Defined in: [visualizations/InteractionManager.ts:207](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L207)

Clear the most recent interaction (LIFO).
Returns true if an interaction was cleared, false if the stack was empty.

#### Returns

`boolean`

***

### destroy()

> **destroy**(): `void`

Defined in: [visualizations/InteractionManager.ts:238](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L238)

Destroy the manager, removing the keyboard listener

#### Returns

`void`

***

### pushBrush()

> **pushBrush**(`columnName`, `viz`): `void`

Defined in: [visualizations/InteractionManager.ts:140](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L140)

Push a brush interaction onto the stack.
Removes any existing interaction for the same column first.

#### Parameters

##### columnName

`string`

##### viz

[`InteractiveVisualization`](../type-aliases/InteractiveVisualization.md)

#### Returns

`void`

***

### pushSelection()

> **pushSelection**(`columnName`, `viz`): `void`

Defined in: [visualizations/InteractionManager.ts:149](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L149)

Push a selection interaction onto the stack.
Removes any existing interaction for the same column first.

#### Parameters

##### columnName

`string`

##### viz

[`InteractiveVisualization`](../type-aliases/InteractiveVisualization.md)

#### Returns

`void`

***

### removeColumn()

> **removeColumn**(`columnName`): `void`

Defined in: [visualizations/InteractionManager.ts:161](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L161)

Remove all interactions for a given column (does not clear the visualizations).

#### Parameters

##### columnName

`string`

#### Returns

`void`

***

### replaceVisualization()

> **replaceVisualization**(`columnName`, `viz`): `boolean`

Defined in: [visualizations/InteractionManager.ts:173](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/visualizations/InteractionManager.ts#L173)

Point a column's interactions at another visualization without moving
them on the stack. The facade uses it when a column's chart is destroyed
and later re-created, as the column scrolls out of view and back, so
Escape still clears interactions in the order they were made.

#### Parameters

##### columnName

`string`

##### viz

[`InteractiveVisualization`](../type-aliases/InteractiveVisualization.md)

#### Returns

`boolean`

whether the column had an interaction on the stack.
