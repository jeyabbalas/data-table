[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / CSVSourceOptions

# Interface: CSVSourceOptions

Defined in: [data/sourceOptions.ts:11](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L11)

How a CSV source is read. DuckDB detects whatever is left out.

## Properties

### dateFormat?

> `optional` **dateFormat?**: `string`

Defined in: [data/sourceOptions.ts:58](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L58)

The form of the dates in the file, such as `'%m/%d/%Y'`, in the format
specifiers of DuckDB's `strptime`. Every column whose values all fit it
loads as DATE. Without it, dates such as `03/04/2024` load as DATE only
if some row tells their day from their month, `03/25/2024`, and as text
otherwise. ISO dates, `2024-03-04`, need no format.

***

### delimiter?

> `optional` **delimiter?**: `string`

Defined in: [data/sourceOptions.ts:16](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L16)

The character between fields: one character (one UTF-16 code unit),
not a line break or NUL. Default: detected.

***

### encoding?

> `optional` **encoding?**: `string`

Defined in: [data/sourceOptions.ts:72](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L72)

The encoding the file is in, by any name `TextDecoder` knows, such as
`'windows-1252'`, `'shift_jis'` or `'utf-16le'`. A byte-order mark in
the file comes before it, and text passed as a string has none. Default:
UTF-8 if the file reads as that, else the charset its server names, else
Windows-1252, with a `LOAD_ENCODING_GUESSED` warning.

***

### header?

> `optional` **header?**: `boolean`

Defined in: [data/sourceOptions.ts:18](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L18)

Whether the first row holds the column names. Default: detected.

***

### nullValues?

> `optional` **nullValues?**: readonly `string`[]

Defined in: [data/sourceOptions.ts:37](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L37)

Field values read as NULL. They replace DuckDB's default, under which
only an empty field is NULL: include `''` to keep that. None may hold a
NUL character.

***

### sampleSize?

> `optional` **sampleSize?**: `number`

Defined in: [data/sourceOptions.ts:25](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L25)

Rows DuckDB reads to detect the dialect and the column types. Default:
every row, as with `-1`. Fewer load a large file faster, but a later
value is then converted to the type they gave, `0.4` among whole numbers
to 0, or fails the load if it does not convert.

***

### skip?

> `optional` **skip?**: `number`

Defined in: [data/sourceOptions.ts:31](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L31)

Lines to skip at the start of the file, before the header; 0 for none.
Default: detected, with a `LOAD_LINES_SKIPPED` warning for lines left out
that are neither blank nor a `#` comment.

***

### timestampFormat?

> `optional` **timestampFormat?**: `string`

Defined in: [data/sourceOptions.ts:64](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L64)

The form of the timestamps in the file, such as `'%m/%d/%Y %I:%M %p'`,
as `dateFormat`. They load as TIMESTAMP, or as TIMESTAMPTZ if the format
reads their offset (`%z`) or zone (`%Z`).

***

### types?

> `optional` **types?**: `Readonly`\<`Record`\<`string`, `string`\>\>

Defined in: [data/sourceOptions.ts:50](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L50)

DuckDB types of columns, by the names they have in the table, for those
that a guess reads wrongly: `{ sex: 'VARCHAR', iccid: 'VARCHAR' }` for a
column of `F`, which loads as false, and ids of 20 digits, which load as
DOUBLE. One of VARCHAR, BOOLEAN, TINYINT, SMALLINT, INTEGER, BIGINT,
HUGEINT, their unsigned forms (UTINYINT, …), FLOAT, DOUBLE, DECIMAL(p, s),
DATE, TIME, TIMESTAMP and TIMESTAMPTZ. The other columns are typed as
without it. Dates and timestamps are read in ISO form, or in `dateFormat`
and `timestampFormat`. A value that does not convert fails the load. A
name the file lacks rejects it with `LOAD_INVALID_OPTIONS`, listing the
names in `details.missing`, and the table keeps the data it had.
