[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / DerivedColumnManager

# Class: DerivedColumnManager

Defined in: [derived/DerivedColumnManager.ts:195](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L195)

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

Defined in: [derived/DerivedColumnManager.ts:215](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L215)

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

Defined in: [derived/DerivedColumnManager.ts:197](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L197)

VIEW name: __dt_view_<baseTableName>__

## Methods

### addColumn()

> **addColumn**(`def`): `Promise`\<[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)\>

Defined in: [derived/DerivedColumnManager.ts:243](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L243)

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

Defined in: [derived/DerivedColumnManager.ts:589](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L589)

Clean up: drop VIEW, drop all helper tables

#### Returns

`Promise`\<`void`\>

***

### getColumns()

> **getColumns**(): [`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)[]

Defined in: [derived/DerivedColumnManager.ts:234](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L234)

Returns current derived column info list (copy)

#### Returns

[`DerivedColumnInfo`](../interfaces/DerivedColumnInfo.md)[]

***

### getCompletionContext()

> **getCompletionContext**(`baseSchema`): [`CompletionContext`](../../index/interfaces/CompletionContext.md)

Defined in: [derived/DerivedColumnManager.ts:506](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L506)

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

Defined in: [derived/DerivedColumnManager.ts:694](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L694)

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

Defined in: [derived/DerivedColumnManager.ts:229](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L229)

Returns VIEW name if derived columns exist, base table name otherwise

#### Returns

`string`

***

### removeColumn()

> **removeColumn**(`name`): `Promise`\<`void`\>

Defined in: [derived/DerivedColumnManager.ts:449](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L449)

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

Defined in: [derived/DerivedColumnManager.ts:356](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L356)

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

Defined in: [derived/DerivedColumnManager.ts:549](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L549)

Recreate all derived columns from saved definitions (for session restore / undo).
Creates helper tables for vectors, then creates VIEW.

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

Defined in: [derived/DerivedColumnManager.ts:286](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L286)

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

Defined in: [derived/DerivedColumnManager.ts:477](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/derived/DerivedColumnManager.ts#L477)

Validate an expression without adding it. For UI preview/validation button.

#### Parameters

##### expression

`string`

##### alias?

`string`

#### Returns

`Promise`\<\{ `error?`: `string`; `originalType?`: `string`; `type?`: [`DataType`](../../index/type-aliases/DataType.md); `valid`: `boolean`; \}\>
