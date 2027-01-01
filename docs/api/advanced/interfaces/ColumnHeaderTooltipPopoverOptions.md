[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ColumnHeaderTooltipPopoverOptions

# Interface: ColumnHeaderTooltipPopoverOptions

Defined in: [table/ColumnHeaderTooltipPopover.ts:42](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/ColumnHeaderTooltipPopover.ts#L42)

Options accepted by [ColumnHeaderTooltipPopover](../classes/ColumnHeaderTooltipPopover.md).

## Properties

### classPrefix?

> `optional` **classPrefix?**: `string`

Defined in: [table/ColumnHeaderTooltipPopover.ts:44](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/ColumnHeaderTooltipPopover.ts#L44)

CSS class prefix (default: `'dt'`).

***

### portalTarget?

> `optional` **portalTarget?**: `HTMLElement`

Defined in: [table/ColumnHeaderTooltipPopover.ts:49](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/table/ColumnHeaderTooltipPopover.ts#L49)

Where to mount the popover element. Defaults to the page's modal
`<dialog>` around the anchor if there is one, or else `document.body`.
