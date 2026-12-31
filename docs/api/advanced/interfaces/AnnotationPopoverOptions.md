[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / AnnotationPopoverOptions

# Interface: AnnotationPopoverOptions

Defined in: [table/AnnotationPopover.ts:69](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/AnnotationPopover.ts#L69)

Options accepted by [AnnotationPopover](../classes/AnnotationPopover.md).

## Properties

### classPrefix?

> `optional` **classPrefix?**: `string`

Defined in: [table/AnnotationPopover.ts:71](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/AnnotationPopover.ts#L71)

CSS class prefix (default: `'dt'`).

***

### messages?

> `optional` **messages?**: [`Strings`](../../index/interfaces/Strings.md)

Defined in: [table/AnnotationPopover.ts:82](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/AnnotationPopover.ts#L82)

Resolved i18n strings: the section titles, the severity names on the
pills, and the "+N more" and "N hidden by the severity filter" lines
(`messages.annotations`). Defaults to English.

***

### portalTarget?

> `optional` **portalTarget?**: `HTMLElement`

Defined in: [table/AnnotationPopover.ts:76](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/AnnotationPopover.ts#L76)

Where to mount the popover element. Defaults to the page's modal
`<dialog>` around the anchor if there is one, or else `document.body`.

***

### severityFilter?

> `optional` **severityFilter?**: () => [`SeverityFilter`](../../index/interfaces/SeverityFilter.md)

Defined in: [table/AnnotationPopover.ts:89](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/table/AnnotationPopover.ts#L89)

Reads the severity filter in force. The popover leaves out the
annotations whose severity it hides, and says how many it left out.
`createDataTable` passes its store's `getSeverityFilter`. Without it,
every annotation is listed.

#### Returns

[`SeverityFilter`](../../index/interfaces/SeverityFilter.md)
