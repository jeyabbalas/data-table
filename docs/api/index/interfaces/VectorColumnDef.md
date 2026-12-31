[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / VectorColumnDef

# Interface: VectorColumnDef

Defined in: [derived/types.ts:34](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/derived/types.ts#L34)

Pre-computed vector column — values provided by JavaScript

## Properties

### kind

> **kind**: `"vector"`

Defined in: [derived/types.ts:35](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/derived/types.ts#L35)

***

### name

> **name**: `string`

Defined in: [derived/types.ts:36](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/derived/types.ts#L36)

***

### values

> **values**: `ArrayLike`\<`number`\> \| `ArrayLike`\<`string`\> \| `ArrayLike`\<`boolean`\>

Defined in: [derived/types.ts:44](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/derived/types.ts#L44)

One value for each row of the table, in row order. `NaN` is stored as
NULL, a missing value; `±Infinity` stays in a `'float'` column. DuckDB
rounds a fraction in an `'integer'` column, whose integers past 2^53 are
given as text. A `'timestamp'` text with a UTC offset is stored in UTC.

***

### vectorType

> **vectorType**: [`VectorDataType`](../type-aliases/VectorDataType.md)

Defined in: [derived/types.ts:37](https://github.com/jeyabbalas/data-table/blob/346eb643aba50658394ebf7ccd1b7c59fe6868fa/src/derived/types.ts#L37)
