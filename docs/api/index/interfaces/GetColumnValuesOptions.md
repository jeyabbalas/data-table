[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / GetColumnValuesOptions

# Interface: GetColumnValuesOptions

Defined in: [core/Actions.ts:141](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/core/Actions.ts#L141)

Options for [StateActions.getColumnValues](../../advanced/classes/StateActions.md#getcolumnvalues).

## Properties

### limit?

> `optional` **limit?**: `number`

Defined in: [core/Actions.ts:153](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/core/Actions.ts#L153)

Optional cap on the number of returned values. Non-negative integer.

***

### offset?

> `optional` **offset?**: `number`

Defined in: [core/Actions.ts:155](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/core/Actions.ts#L155)

Optional offset applied after WHERE and ORDER BY. Non-negative integer.

***

### scope?

> `optional` **scope?**: `"all"` \| `"filtered"` \| `"selected"`

Defined in: [core/Actions.ts:151](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/core/Actions.ts#L151)

Which rows to include:
- `'all'` (default) — every row in the effective table.
- `'filtered'` — only rows matching the currently active filters.
- `'selected'` — only rows in the current selection (positional indices
  resolved against the current filter/sort view, same semantics as the
  export "selected rows" scope). A position past the end of the view,
  which a filter change can leave in the selection, selects nothing.

***

### signal?

> `optional` **signal?**: `AbortSignal`

Defined in: [core/Actions.ts:157](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/core/Actions.ts#L157)

Optional AbortSignal forwarded to the DuckDB worker.
