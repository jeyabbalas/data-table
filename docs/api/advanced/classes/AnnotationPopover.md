[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / AnnotationPopover

# Class: AnnotationPopover

Defined in: [table/AnnotationPopover.ts:183](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L183)

Shared, body-portalled popover singleton that renders the intersection of
row, column, and cell annotations on hover / focus of an annotated grid
element. One instance per `DataTable` is enough — the facade owns
one and threads it to every renderer that emits annotation tints.

## Constructors

### Constructor

> **new AnnotationPopover**(`options?`): `AnnotationPopover`

Defined in: [table/AnnotationPopover.ts:207](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L207)

#### Parameters

##### options?

[`AnnotationPopoverOptions`](../interfaces/AnnotationPopoverOptions.md) = `{}`

#### Returns

`AnnotationPopover`

## Methods

### cancelGraceHide()

> **cancelGraceHide**(): `void`

Defined in: [table/AnnotationPopover.ts:415](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L415)

Cancel a pending grace-period hide (user moved pointer back in time).

#### Returns

`void`

***

### destroy()

> **destroy**(): `void`

Defined in: [table/AnnotationPopover.ts:423](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L423)

Tear down the popover and remove its element from the DOM.

#### Returns

`void`

***

### getId()

> **getId**(): `string`

Defined in: [table/AnnotationPopover.ts:255](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L255)

Element id for the popover. Anchors write this into `aria-describedby`.

#### Returns

`string`

***

### hide()

> **hide**(): `void`

Defined in: [table/AnnotationPopover.ts:380](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L380)

Dismiss the popover and detach all listeners. Idempotent.

#### Returns

`void`

***

### isOpen()

> **isOpen**(): `boolean`

Defined in: [table/AnnotationPopover.ts:267](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L267)

`true` if the popover is open against any anchor.

#### Returns

`boolean`

***

### isOpenFor()

> **isOpenFor**(`anchor`): `boolean`

Defined in: [table/AnnotationPopover.ts:260](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L260)

`true` if the popover is currently anchored to `anchor`.

#### Parameters

##### anchor

`HTMLElement`

#### Returns

`boolean`

***

### scheduleGraceHide()

> **scheduleGraceHide**(): `void`

Defined in: [table/AnnotationPopover.ts:405](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L405)

Start a grace-period timer that hides the popover unless cancelled.

#### Returns

`void`

***

### show()

> **show**(`anchor`, `annotations`): `void`

Defined in: [table/AnnotationPopover.ts:288](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/AnnotationPopover.ts#L288)

Display the popover anchored to `anchor`, listing `annotations` by scope
(row, then column, then cell), each scope in the order given, five at
most each. Annotations the severity filter hides are left out; when it
hides every one, or `annotations` is empty, the popover hides instead.

#### Parameters

##### anchor

`HTMLElement`

##### annotations

readonly [`Annotation`](../../index/type-aliases/Annotation.md)[]

#### Returns

`void`
