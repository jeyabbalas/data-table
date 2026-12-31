[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / ExpressionEditorFactory

# Type Alias: ExpressionEditorFactory

> **ExpressionEditorFactory** = (`container`, `context`, `config`) => [`ExpressionEditor`](../interfaces/ExpressionEditor.md)

Defined in: [derived/ExpressionEditorTypes.ts:67](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/derived/ExpressionEditorTypes.ts#L67)

Factory function for creating expression editors.
Downstream apps provide this to use DefaultExpressionEditor, Monaco or
similar. If not provided, CodeMirrorExpressionEditor is used.

`config` is the dialog's placeholder and accessible name, in the table's
language. Pass it on, as
`(c, ctx, config) => new DefaultExpressionEditor(c, ctx, 'dt', undefined, config)`
does. A factory written for two arguments still fits this type.

## Parameters

### container

`HTMLElement`

### context

[`CompletionContext`](../interfaces/CompletionContext.md)

### config

[`ExpressionEditorConfig`](../interfaces/ExpressionEditorConfig.md)

## Returns

[`ExpressionEditor`](../interfaces/ExpressionEditor.md)
