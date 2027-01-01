[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / JSONSourceOptions

# Interface: JSONSourceOptions

Defined in: [data/sourceOptions.ts:76](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L76)

How a JSON source is read. DuckDB detects whatever is left out.

## Properties

### dateFormat?

> `optional` **dateFormat?**: `string`

Defined in: [data/sourceOptions.ts:114](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L114)

The form of the dates in the file, such as `'%m/%d/%Y'`, in the format
specifiers of DuckDB's `strptime`. Every column of strings that all fit
it loads as DATE. Without it, only ISO dates do, `2024-03-04`. Dates in
lists and objects stay text.

***

### encoding?

> `optional` **encoding?**: `string`

Defined in: [data/sourceOptions.ts:128](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L128)

The encoding the file is in, by any name `TextDecoder` knows, such as
`'windows-1252'`, `'shift_jis'` or `'utf-16le'`. A byte-order mark in
the file comes before it, and text passed as a string has none. Default:
UTF-8 if the file reads as that, else the charset its server names, else
Windows-1252, with a `LOAD_ENCODING_GUESSED` warning.

***

### format?

> `optional` **format?**: `"array"` \| `"ndjson"`

Defined in: [data/sourceOptions.ts:81](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L81)

`'array'` for one JSON array of objects, `'ndjson'` for one object per
line. Default: `'ndjson'` for text that starts with `{`, else `'array'`.

***

### maxDepth?

> `optional` **maxDepth?**: `number`

Defined in: [data/sourceOptions.ts:93](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L93)

How many levels of nested objects get types of their own. Values nested
deeper load as JSON text. Default: no limit.

***

### sampleSize?

> `optional` **sampleSize?**: `number`

Defined in: [data/sourceOptions.ts:88](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L88)

Objects DuckDB reads to detect the column types. Default: every one, as
with `-1`. Fewer load a large file faster, but a later value is then
converted to the type they gave, `0.4` among whole numbers to 0. One that
does not convert, or a key that they lack, fails the load.

***

### timestampFormat?

> `optional` **timestampFormat?**: `string`

Defined in: [data/sourceOptions.ts:120](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L120)

The form of the timestamps in the file, such as `'%m/%d/%Y %I:%M %p'`,
as `dateFormat`. They load as TIMESTAMP, or as TIMESTAMPTZ if the format
reads their offset (`%z`) or zone (`%Z`).

***

### types?

> `optional` **types?**: `Readonly`\<`Record`\<`string`, `string`\>\>

Defined in: [data/sourceOptions.ts:107](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L107)

DuckDB types of columns, by the names they have in the table, for those
that a guess reads wrongly: `{ iccid: 'VARCHAR' }` for ids of 20 digits
and more, which load as DOUBLE. One of VARCHAR, BOOLEAN, TINYINT,
SMALLINT, INTEGER, BIGINT, HUGEINT, their unsigned forms (UTINYINT, …),
FLOAT, DOUBLE, DECIMAL(p, s), DATE, TIME, TIMESTAMP and TIMESTAMPTZ. The
other columns are typed as without it. A list or an object read as
VARCHAR is its JSON. Dates and timestamps are read in ISO form, or in
`dateFormat` and `timestampFormat`. A value that does not convert fails
the load. A name the file lacks rejects it with `LOAD_INVALID_OPTIONS`,
listing the names in `details.missing`, and the table keeps the data it
had.
