[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / buildCompletionContext

# Function: buildCompletionContext()

> **buildCompletionContext**(`columns`, `options?`): [`CompletionContext`](../../index/interfaces/CompletionContext.md)

Defined in: [sql-editor/extensions.ts:96](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/sql-editor/extensions.ts#L96)

Build a `CompletionContext` from any column-like array.

Accepts inputs as terse as `[{name: 'foo'}]` or as full as
`ColumnSchema[]`. When both `originalType` and `type` are present
`originalType` wins (matches the data-table's internal behavior). Unknown
types fall back to an empty string. `isDerived` defaults to `false`.

**System columns:** nothing filters the synthetic `__rowid__` out, neither
this function nor `actions.getCompletionContext()`, so with the columns of
a table it appears in the autocomplete dropdown. An expression can use
it, as in `hash(__rowid__)`. To leave it out, drop the column named
`'__rowid__'` from what you pass on, here or in the `context` you give
`createSqlExtensions`.

## Parameters

### columns

readonly `object`[]

Source columns. Extra fields are ignored.

### options?

Optional `functions` array forwarded to `CompletionContext.functions`.

#### functions?

readonly `string`[]

## Returns

[`CompletionContext`](../../index/interfaces/CompletionContext.md)

A `CompletionContext` ready to pass to `createSqlExtensions` or
         `CodeMirrorExpressionEditor`.
