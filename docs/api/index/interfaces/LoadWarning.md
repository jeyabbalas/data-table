[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / LoadWarning

# Interface: LoadWarning

Defined in: [data/sourceOptions.ts:184](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L184)

Something the app may want to know about a load that succeeded. A table
emits each as a `warning` event.

## Properties

### code

> **code**: `string`

Defined in: [data/sourceOptions.ts:192](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L192)

- `'LOAD_ENCODING_GUESSED'`: `details.encoding` names the encoding used.
- `'LOAD_LINES_SKIPPED'`: `details.lines` counts the lines above the table
  in a CSV that were left out.
- `'LOAD_ROWS_PADDED'`: `details.rows` counts the rows of a CSV that have
  fewer fields than others, and NULL for the missing ones.

***

### details

> **details**: `Record`\<`string`, `unknown`\>

Defined in: [data/sourceOptions.ts:194](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L194)

***

### message

> **message**: `string`

Defined in: [data/sourceOptions.ts:193](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L193)
