[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / VisibleRange

# Interface: VisibleRange

Defined in: [table/VirtualScroller.ts:49](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/VirtualScroller.ts#L49)

Represents the currently visible range of rows

## Properties

### end

> **end**: `number`

Defined in: [table/VirtualScroller.ts:53](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/VirtualScroller.ts#L53)

Last visible row index (exclusive)

***

### offsetY

> **offsetY**: `number`

Defined in: [table/VirtualScroller.ts:59](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/VirtualScroller.ts#L59)

Physical Y offset in px at which the viewport container is positioned
inside the (possibly height-capped) content element. Equals
`start * rowHeight` whenever the dataset fits under the cap.

***

### start

> **start**: `number`

Defined in: [table/VirtualScroller.ts:51](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/VirtualScroller.ts#L51)

First visible row index (inclusive)
