[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ColumnHeaderTooltipPopoverOptions

# Interface: ColumnHeaderTooltipPopoverOptions

Defined in: [table/ColumnHeaderTooltipPopover.ts:42](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L42)

Options accepted by [ColumnHeaderTooltipPopover](../classes/ColumnHeaderTooltipPopover.md).

## Properties

### classPrefix?

> `optional` **classPrefix?**: `string`

Defined in: [table/ColumnHeaderTooltipPopover.ts:44](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L44)

CSS class prefix (default: `'dt'`).

***

### portalTarget?

> `optional` **portalTarget?**: `HTMLElement`

Defined in: [table/ColumnHeaderTooltipPopover.ts:49](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/table/ColumnHeaderTooltipPopover.ts#L49)

Where to mount the popover element. Defaults to the page's modal
`<dialog>` around the anchor if there is one, or else `document.body`.
