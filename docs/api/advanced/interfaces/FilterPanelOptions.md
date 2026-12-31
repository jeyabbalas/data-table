[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / FilterPanelOptions

# Interface: FilterPanelOptions

Defined in: [filters/FilterPanel.ts:46](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPanel.ts#L46)

Options for FilterPanel

## Properties

### classPrefix?

> `optional` **classPrefix?**: `string`

Defined in: [filters/FilterPanel.ts:48](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPanel.ts#L48)

CSS class prefix (default: 'dt')

***

### colorSchemeSource?

> `optional` **colorSchemeSource?**: `HTMLElement`

Defined in: [filters/FilterPanel.ts:62](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPanel.ts#L62)

Element to mirror `data-dt-color-scheme` from (typically the owning
table's `.dt-root`). Keeps the panel's theming in sync when the table's
color scheme changes at runtime (see `DataTable.setColorScheme` on the
facade).

***

### instanceId?

> `optional` **instanceId?**: `string`

Defined in: [filters/FilterPanel.ts:55](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPanel.ts#L55)

Unique per-instance identifier mixed into the title's id, which names
the panel, so two tables on the same page don't share it. Normally
supplied by `createDataTable()`; a panel constructed without one
generates its own.

***

### messages?

> `optional` **messages?**: [`Strings`](../../index/interfaces/Strings.md)

Defined in: [filters/FilterPanel.ts:64](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPanel.ts#L64)

Resolved i18n strings. Defaults to English.
