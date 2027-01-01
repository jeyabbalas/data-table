[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / LoadOptions

# Interface: LoadOptions

Defined in: [data/WorkerBridge.ts:34](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L34)

Low-level options accepted by [WorkerBridge.loadData](../classes/WorkerBridge.md#loaddata): the format,
the table name, and how the source is read, per format (the fields of
[SourceOptions](SourceOptions.md)). Most consumers use the higher-level
`table.loadData(source, opts?)` facade instead, which builds these from a
`File` / URL / Blob input and its `sourceOptions`.

## Extends

- [`SourceOptions`](SourceOptions.md)

## Properties

### charset?

> `optional` **charset?**: `string`

Defined in: [data/WorkerBridge.ts:41](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L41)

The `charset` in the `Content-Type` a CSV or JSON source was served with,
to read it as when it is not UTF-8.

***

### csv?

> `optional` **csv?**: [`CSVSourceOptions`](CSVSourceOptions.md)

Defined in: [data/sourceOptions.ts:173](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L173)

Read by a CSV load.

#### Inherited from

[`SourceOptions`](SourceOptions.md).[`csv`](SourceOptions.md#csv)

***

### format

> **format**: `"csv"` \| `"json"` \| `"parquet"`

Defined in: [data/WorkerBridge.ts:35](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L35)

***

### json?

> `optional` **json?**: [`JSONSourceOptions`](JSONSourceOptions.md)

Defined in: [data/sourceOptions.ts:175](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L175)

Read by a JSON load.

#### Inherited from

[`SourceOptions`](SourceOptions.md).[`json`](SourceOptions.md#json)

***

### parquet?

> `optional` **parquet?**: [`ParquetSourceOptions`](ParquetSourceOptions.md)

Defined in: [data/sourceOptions.ts:177](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L177)

Read by a Parquet load.

#### Inherited from

[`SourceOptions`](SourceOptions.md).[`parquet`](SourceOptions.md#parquet)

***

### tableName?

> `optional` **tableName?**: `string`

Defined in: [data/WorkerBridge.ts:36](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/WorkerBridge.ts#L36)

***

### timezone?

> `optional` **timezone?**: `string`

Defined in: [data/sourceOptions.ts:171](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/data/sourceOptions.ts#L171)

The time zone DuckDB works in, as an IANA name such as
`'America/New_York'`. SQL on TIMESTAMPTZ values uses it: date parts,
truncation, and casts to DATE or text, as in derived columns, SQL
filters and the bins of a date histogram. And in the text columns the
loader converts to dates and times, timestamps that carry this zone's
own offset load as TIMESTAMP, the local time as written, where other
offsets make the column TIMESTAMPTZ. Cells show TIMESTAMPTZ values in
UTC either way. It is a setting of the worker's DuckDB connection, so it
holds for every table on one `WorkerBridge`, and every load sets it: to
UTC unless given. Default: `'UTC'`. A name DuckDB does not know rejects
the load with `LOAD_INVALID_TIMEZONE`, and the table keeps the data it
had.

#### Inherited from

[`SourceOptions`](SourceOptions.md).[`timezone`](SourceOptions.md#timezone)
