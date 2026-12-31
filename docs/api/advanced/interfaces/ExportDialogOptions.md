[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / ExportDialogOptions

# Interface: ExportDialogOptions

Defined in: [export/ExportDialog.ts:69](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportDialog.ts#L69)

Construction options for [ExportDialog](../classes/ExportDialog.md).

## Properties

### classPrefix?

> `optional` **classPrefix?**: `string`

Defined in: [export/ExportDialog.ts:71](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportDialog.ts#L71)

CSS class prefix (default: 'dt')

***

### colorSchemeSource?

> `optional` **colorSchemeSource?**: `HTMLElement`

Defined in: [export/ExportDialog.ts:85](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportDialog.ts#L85)

Element to mirror `data-dt-color-scheme` from. The dialog backdrop
portals to `<body>` so it doesn't inherit from `.dt-root` via the DOM —
pass the `.dt-root` element here to keep it theme-synced.

***

### instanceId?

> `optional` **instanceId?**: `string`

Defined in: [export/ExportDialog.ts:79](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportDialog.ts#L79)

Unique per-instance identifier mixed into element IDs and radio group
names, so two tables on the same page don't collide on
`aria-labelledby` targets or share a checked radio. Normally supplied
by `createDataTable()`; a dialog constructed without one generates its
own.

***

### messages?

> `optional` **messages?**: [`Strings`](../../index/interfaces/Strings.md)

Defined in: [export/ExportDialog.ts:87](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/export/ExportDialog.ts#L87)

Resolved i18n strings. Defaults to English.
