[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ColumnHeaderTooltipPopover

# Class: ColumnHeaderTooltipPopover

Defined in: [table/ColumnHeaderTooltipPopover.ts:137](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L137)

Shared, body-portalled popover singleton that renders the structured
column-header tooltip set via `actions.setColumnHeaderTooltip`. Anchored
on hover / focus of the column-name span. Pairs with
[AnnotationPopover](AnnotationPopover.md) but lives at a higher z-index so they don't
collide.

## Constructors

### Constructor

> **new ColumnHeaderTooltipPopover**(`options?`): `ColumnHeaderTooltipPopover`

Defined in: [table/ColumnHeaderTooltipPopover.ts:154](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L154)

#### Parameters

##### options?

[`ColumnHeaderTooltipPopoverOptions`](../interfaces/ColumnHeaderTooltipPopoverOptions.md) = `{}`

#### Returns

`ColumnHeaderTooltipPopover`

## Methods

### cancelGraceHide()

> **cancelGraceHide**(): `void`

Defined in: [table/ColumnHeaderTooltipPopover.ts:295](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L295)

Cancel a pending grace-period hide (user moved pointer back in time).

#### Returns

`void`

***

### destroy()

> **destroy**(): `void`

Defined in: [table/ColumnHeaderTooltipPopover.ts:303](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L303)

Tear down the popover and remove its element from the DOM.

#### Returns

`void`

***

### getElement()

> **getElement**(): `HTMLElement` \| `null`

Defined in: [table/ColumnHeaderTooltipPopover.ts:186](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L186)

The popover's DOM element, or null until first [show](#show).

#### Returns

`HTMLElement` \| `null`

***

### getId()

> **getId**(): `string`

Defined in: [table/ColumnHeaderTooltipPopover.ts:181](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L181)

Element id for the popover. Anchors write this into `aria-describedby`.

#### Returns

`string`

***

### hide()

> **hide**(): `void`

Defined in: [table/ColumnHeaderTooltipPopover.ts:262](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L262)

Dismiss the popover and detach all listeners. Idempotent.

#### Returns

`void`

***

### isOpen()

> **isOpen**(): `boolean`

Defined in: [table/ColumnHeaderTooltipPopover.ts:198](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L198)

`true` if the popover is open against any anchor.

#### Returns

`boolean`

***

### isOpenFor()

> **isOpenFor**(`anchor`): `boolean`

Defined in: [table/ColumnHeaderTooltipPopover.ts:191](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L191)

`true` if the popover is currently anchored to `anchor`.

#### Parameters

##### anchor

`HTMLElement`

#### Returns

`boolean`

***

### refresh()

> **refresh**(`anchor`, `content`): `void`

Defined in: [table/ColumnHeaderTooltipPopover.ts:248](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L248)

Re-render the popover in place when content changes for the currently
shown anchor. No-op when not currently shown for `anchor` (so callers
can safely invoke this on every signal change without forcing the
popover open).

#### Parameters

##### anchor

`HTMLElement`

##### content

[`ColumnHeaderTooltipContent`](../../index/interfaces/ColumnHeaderTooltipContent.md)

#### Returns

`void`

***

### scheduleGraceHide()

> **scheduleGraceHide**(): `void`

Defined in: [table/ColumnHeaderTooltipPopover.ts:285](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L285)

Start a grace-period timer that hides the popover unless cancelled.

#### Returns

`void`

***

### show()

> **show**(`anchor`, `content`): `void`

Defined in: [table/ColumnHeaderTooltipPopover.ts:206](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L206)

Display the popover anchored to `anchor` with the given content.
Empty content (no title, description, or items) hides the popover.

#### Parameters

##### anchor

`HTMLElement`

##### content

[`ColumnHeaderTooltipContent`](../../index/interfaces/ColumnHeaderTooltipContent.md)

#### Returns

`void`
