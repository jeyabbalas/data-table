[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / DerivedColumnManager

# Class: DerivedColumnManager

Defined in: [derived/DerivedColumnManager.ts:209](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L209)

Owns derived-column lifecycle: validates SQL expressions through DuckDB
(binding, without reading a row, the column each would be in the VIEW),
maintains a wrapper VIEW (`__dt_view_<baseTableName>__`) over the source
table, generates SELECT lists for each derived column, and re-validates
dependents on rename / replace. Every change is all or nothing: when one
fails, the derived columns and the VIEW are as they were. Composed by the
facade; reachable on `/advanced` for power users.

## Constructors

### Constructor

> **new DerivedColumnManager**(`bridge`, `baseTableName`, `getTotalRows?`): `DerivedColumnManager`

Defined in: [derived/DerivedColumnManager.ts:254](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L254)

#### Parameters

##### bridge

[`WorkerBridge`](../../index/classes/WorkerBridge.md)

##### baseTableName

`string`

##### getTotalRows?

() => `number`

#### Returns

`DerivedColumnManager`

## Properties

### viewName

> `readonly` **viewName**: `string`

Defined in: [derived/DerivedColumnManager.ts:211](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L211)

VIEW name: __dt_view_<baseTableName>__

## Methods

### addColumn()

> **addColumn**(`def`): `Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

Defined in: [derived/DerivedColumnManager.ts:294](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L294)

Add a derived column. Validates expression (or creates helper table for vectors),
detects type via DuckDB, recreates VIEW, returns its info. All or nothing: when
any step fails, the derived columns and the VIEW are as they were.

#### Parameters

##### def

[`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)

#### Returns

`Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

***

### destroy()

> **destroy**(): `Promise`\<`void`\>

Defined in: [derived/DerivedColumnManager.ts:682](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L682)

Clean up: drop VIEW, drop all helper tables

#### Returns

`Promise`\<`void`\>

***

### getColumns()

> **getColumns**(): [`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)[]

Defined in: [derived/DerivedColumnManager.ts:285](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L285)

Returns current derived column info list (copy)

#### Returns

[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)[]

***

### getCompletionContext()

> **getCompletionContext**(`baseSchema`): [`CompletionContext`](../../index/interfaces/CompletionContext.md)

Defined in: [derived/DerivedColumnManager.ts:571](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L571)

Build completion context for editor autocompletion.
Lists all base + derived column names with types.

#### Parameters

##### baseSchema

[`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]

#### Returns

[`CompletionContext`](../../index/interfaces/CompletionContext.md)

***

### getDependents()

> **getDependents**(`columnName`): `string`[]

Defined in: [derived/DerivedColumnManager.ts:790](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L790)

Return names of expression columns that directly reference the given column.
Used for deletion protection and rename blocking.

#### Parameters

##### columnName

`string`

#### Returns

`string`[]

***

### getEffectiveTableName()

> **getEffectiveTableName**(): `string`

Defined in: [derived/DerivedColumnManager.ts:269](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L269)

Returns VIEW name if derived columns exist, base table name otherwise

#### Returns

`string`

***

### getRowRangeTableName()

> **getRowRangeTableName**(): `string`

Defined in: [derived/DerivedColumnManager.ts:280](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L280)

The relation to read a range of `__rowid__` from: the same columns as
[getEffectiveTableName](#geteffectivetablename), but joined on `__rowid__`. DuckDB skips to
such a range through a `LEFT JOIN`, and reads every row up to the last
through a join by position: 1 ms against 90 ms for 128 rows of 12 columns
at 5 million. Any other read is faster through the join by position.

#### Returns

`string`

***

### rebuildColumns()

> **rebuildColumns**(`defs`, `columnNames?`, `onSkipped?`): `Promise`\<[`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]\>

Defined in: [derived/DerivedColumnManager.ts:602](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L602)

Make `defs` the derived columns, in place of those there are, for an undo
or a redo: [restoreColumns](#restorecolumns), but that the stored values of a vector
column of this manager serve the one of `defs` that has the same, under
whatever name. Storing them takes a statement for each thousand, and the
VIEW, which is built anew, next to nothing.

#### Parameters

##### defs

[`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)[]

##### columnNames?

readonly `string`[]

##### onSkipped?

(`def`, `error`) => `void`

#### Returns

`Promise`\<[`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]\>

***

### removeColumn()

> **removeColumn**(`name`): `Promise`\<`void`\>

Defined in: [derived/DerivedColumnManager.ts:514](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L514)

Remove a derived column. Drops helper table if vector.
Recreates VIEW without column, or drops VIEW entirely if last derived column.
All or nothing: when the VIEW cannot be rebuilt or dropped, the column stays,
with its helper table.

#### Parameters

##### name

`string`

#### Returns

`Promise`\<`void`\>

***

### replaceColumn()

> **replaceColumn**(`name`, `newDef`): `Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

Defined in: [derived/DerivedColumnManager.ts:420](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L420)

Replace a derived column at the same name with a new definition.

Same-name-only — does not support renaming (use [updateColumn](#updatecolumn) for that).
Pre-flights every dependent against the proposed new def before touching the
VIEW. On dependent incompatibility, throws a `DEPENDENTS_INCOMPATIBLE` error
whose `details.dependentsAffected` lists the dependent names and
`details.reasons` maps each name to the DuckDB error. All or nothing, as
[updateColumn](#updatecolumn) is.

#### Parameters

##### name

`string`

##### newDef

[`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)

#### Returns

`Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

***

### restoreColumns()

> **restoreColumns**(`defs`, `columnNames?`, `onSkipped?`): `Promise`\<[`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]\>

Defined in: [derived/DerivedColumnManager.ts:642](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L642)

Recreate all derived columns from saved definitions, for a session
restore. Creates helper tables for vectors, then creates VIEW.

Each column is added once the ones its expression reads are there, since
an edit can make a column read one after it in the list. The columns
keep the order of the list.

Skips columns that fail with a warning: one whose expression no longer
binds, and one named as a column of `columnNames` or one restored before
it, ignoring the case of ASCII letters as DuckDB does (`Total` beside
`total`, which the VIEW would rename `Total_1`, so that reads of "Total"
returned `total`'s values), or `__rowid__` in any case.

#### Parameters

##### defs

[`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)[]

##### columnNames?

readonly `string`[] = `[]`

The names of the columns of the table itself, which
  the derived columns are restored beside.

##### onSkipped?

(`def`, `error`) => `void`

Told of each column skipped, with why. An error of
  DuckDB's is the `cause` of one coded `EXPRESSION_INVALID`.

#### Returns

`Promise`\<[`ColumnSchema`](../../index/interfaces/ColumnSchema.md)[]\>

***

### updateColumn()

> **updateColumn**(`oldName`, `def`): `Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

Defined in: [derived/DerivedColumnManager.ts:347](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L347)

Update a derived column's expression/name/values.
Validates, recreates VIEW (and helper table if vector). Returns updated info.
All or nothing: when any step fails, the column keeps its definition, and a
vector column its helper table. Once it has landed, [getColumns](#getcolumns) has
the types it gave the columns that read this one.

#### Parameters

##### oldName

`string`

##### def

[`DerivedColumnDef`](../../index/type-aliases/DerivedColumnDef.md)

#### Returns

`Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

***

### validateExpression()

> **validateExpression**(`expression`, `alias?`): `Promise`\<\{ `error?`: `string`; `originalType?`: `string`; `type?`: [`DataType`](../../index/type-aliases/DataType.md); `valid`: `boolean`; \}\>

Defined in: [derived/DerivedColumnManager.ts:542](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/derived/DerivedColumnManager.ts#L542)

Validate an expression without adding it. For UI preview/validation button.

#### Parameters

##### expression

`string`

##### alias?

`string`

#### Returns

`Promise`\<\{ `error?`: `string`; `originalType?`: `string`; `type?`: [`DataType`](../../index/type-aliases/DataType.md); `valid`: `boolean`; \}\>
