[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / FilterPresetPanelOptions

# Interface: FilterPresetPanelOptions

Defined in: [filters/FilterPresetPanel.ts:19](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L19)

Construction options for [FilterPresetPanel](../classes/FilterPresetPanel.md).

## Properties

### allowRawSQL?

> `optional` **allowRawSQL?**: `boolean`

Defined in: [filters/FilterPresetPanel.ts:37](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L37)

Let the Import button take presets that hold raw SQL. Default: `false`.
Such a preset is a program: it can send the table to another server. See
[FilterPresetManager.importFromJSON](../../index/classes/FilterPresetManager.md#importfromjson) before turning it on.

***

### classPrefix?

> `optional` **classPrefix?**: `string`

Defined in: [filters/FilterPresetPanel.ts:20](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L20)

***

### colorSchemeSource?

> `optional` **colorSchemeSource?**: `HTMLElement`

Defined in: [filters/FilterPresetPanel.ts:29](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L29)

Element to mirror `data-dt-color-scheme` from (typically `.dt-root`).

***

### instanceId?

> `optional` **instanceId?**: `string`

Defined in: [filters/FilterPresetPanel.ts:27](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L27)

Unique per-instance identifier mixed into the title's id, which names
the panel, so two tables on the same page don't share it. Normally
supplied by `createDataTable()`; a panel constructed without one
generates its own.

***

### messages?

> `optional` **messages?**: [`Strings`](../../index/interfaces/Strings.md)

Defined in: [filters/FilterPresetPanel.ts:31](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/filters/FilterPresetPanel.ts#L31)

Resolved i18n strings. Defaults to English.
