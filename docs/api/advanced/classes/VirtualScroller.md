[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / VirtualScroller

# Class: VirtualScroller

Defined in: [table/VirtualScroller.ts:134](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L134)

Fixed-row-height virtual scroller — emits a `VisibleRange` whenever the
viewport crosses a row boundary so the host renders only the rows that are
actually on screen. Composed internally by [TableBody](TableBody.md); reach for
the class on `/advanced` when building a custom row renderer.

**Scroll-space compression:** the physical spacer height is capped at
`maxVirtualHeight` (default 15,000,000 px) because browsers silently clamp
element heights. Below the cap the scroller behaves exactly as if the
spacer were `totalRows * rowHeight` tall. Above it, a dual-mode mapping
translates physical scroll positions into virtual ones: small deltas
(wheel, trackpad, keyboard, and what of them piles up in one frame) move
the virtual position linearly for native feel, while deltas as large as
dragging the scrollbar thumb makes them map proportionally across the full
range, with exact reconciliation at the top and bottom edges. A change of
the row count or of the page's zoom keeps the row at the top of the view.

## Example

```ts
import { VirtualScroller } from '@jeyabbalas/data-table/advanced';

const scroller = new VirtualScroller(container, { rowHeight: 32 });
scroller.setTotalRows(10_000);

scroller.onScroll((range) => {
  // Render rows from range.start to range.end
  // Position container at range.offsetY
});

// Later:
scroller.destroy();
```

## See

 - VirtualScrollerOptions
 - VisibleRange
 - ScrollCallback

## Constructors

### Constructor

> **new VirtualScroller**(`container`, `options`): `VirtualScroller`

Defined in: [table/VirtualScroller.ts:183](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L183)

#### Parameters

##### container

`HTMLElement`

##### options

[`VirtualScrollerOptions`](../interfaces/VirtualScrollerOptions.md)

#### Returns

`VirtualScroller`

## Methods

### destroy()

> **destroy**(): `void`

Defined in: [table/VirtualScroller.ts:806](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L806)

Destroy the virtual scroller and clean up resources

#### Returns

`void`

***

### getContentContainer()

> **getContentContainer**(): `HTMLElement`

Defined in: [table/VirtualScroller.ts:733](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L733)

Get the content container element

This is the spacer element that sets the scrollable area size.

#### Returns

`HTMLElement`

***

### getRowHeight()

> **getRowHeight**(): `number`

Defined in: [table/VirtualScroller.ts:774](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L774)

Get the row height

#### Returns

`number`

***

### getScrollContainer()

> **getScrollContainer**(): `HTMLElement`

Defined in: [table/VirtualScroller.ts:724](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L724)

Get the scroll container element

In external mode, returns the external scroll source.
In legacy mode, returns the internal scroll container.

#### Returns

`HTMLElement`

***

### getScrollTop()

> **getScrollTop**(): `number`

Defined in: [table/VirtualScroller.ts:744](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L744)

Get the current physical scroll top position

This is the raw `scrollTop` of the scroll element. Above the height
cap it diverges from row space — use [getVirtualScrollTop](#getvirtualscrolltop) for
the virtual-space position; the two are identical below the cap.

#### Returns

`number`

***

### getTotalRows()

> **getTotalRows**(): `number`

Defined in: [table/VirtualScroller.ts:600](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L600)

Get the total number of rows

#### Returns

`number`

***

### getViewportContainer()

> **getViewportContainer**(): `HTMLElement`

Defined in: [table/VirtualScroller.ts:714](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L714)

Get the viewport container element

This is where rows should be rendered.

#### Returns

`HTMLElement`

***

### getViewportHeight()

> **getViewportHeight**(): `number`

Defined in: [table/VirtualScroller.ts:767](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L767)

Get the viewport height

#### Returns

`number`

***

### getVirtualScrollTop()

> **getVirtualScrollTop**(): `number`

Defined in: [table/VirtualScroller.ts:755](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L755)

Get the current scroll position in virtual space

Virtual-space counterpart of `getScrollTop()`; identical below the
height cap. While the table is hidden, and `scrollTop` reads 0, it is the
position from before.

#### Returns

`number`

***

### getVisibleRange()

> **getVisibleRange**(): [`VisibleRange`](../interfaces/VisibleRange.md)

Defined in: [table/VirtualScroller.ts:593](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L593)

Get the current visible range

#### Returns

[`VisibleRange`](../interfaces/VisibleRange.md)

***

### isDestroyed()

> **isDestroyed**(): `boolean`

Defined in: [table/VirtualScroller.ts:781](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L781)

Check if the scroller has been destroyed

#### Returns

`boolean`

***

### onScroll()

> **onScroll**(`callback`): () => `void`

Defined in: [table/VirtualScroller.ts:696](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L696)

Subscribe to scroll events

#### Parameters

##### callback

[`ScrollCallback`](../type-aliases/ScrollCallback.md)

Function to call when visible range changes

#### Returns

Unsubscribe function

() => `void`

***

### refresh()

> **refresh**(): `void`

Defined in: [table/VirtualScroller.ts:791](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L791)

Force a recalculation of the visible range

Useful when the viewport size changes. After a zoom of the page, which
can change the height the browser lays out, the spacer is fitted to it.

#### Returns

`void`

***

### scrollToRow()

> **scrollToRow**(`index`, `align?`): `void`

Defined in: [table/VirtualScroller.ts:615](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L615)

Scroll to a specific row

The target is computed in virtual space, so any index lands exactly even
above the height cap, a target just short of the top or bottom edge
included: its physical position keeps off the pixels the scroll mapping
snaps to the edge.

#### Parameters

##### index

`number`

Row index to scroll to

##### align?

[`ScrollAlign`](../type-aliases/ScrollAlign.md) = `'start'`

Where to position the row in the viewport (default: 'start')

#### Returns

`void`

***

### setContentWidth()

> **setContentWidth**(`width`): `void`

Defined in: [table/VirtualScroller.ts:582](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L582)

Set the content width for horizontal scrolling

This sets the width of the spacer element AND the content containers
to force the scroll container to recognize the full content width.

#### Parameters

##### width

`number`

Total width in pixels

#### Returns

`void`

***

### setTotalRows()

> **setTotalRows**(`count`): `void`

Defined in: [table/VirtualScroller.ts:501](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/VirtualScroller.ts#L501)

Set the total number of rows

Updates the (height-capped) content container height and recalculates
the visible range. The row at the top of the view stays there, whichever
side of the cap the old and the new height are on; with fewer rows than
that, the last ones show.

#### Parameters

##### count

`number`

#### Returns

`void`
