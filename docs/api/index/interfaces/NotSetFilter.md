[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / NotSetFilter

# Interface: NotSetFilter

Defined in: [filters/FilterTypes.ts:132](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L132)

Set-exclusion filter (`column NOT IN (values)`). Mirror of [SetFilter](SetFilter.md).

## Properties

### column

> **column**: `string`

Defined in: [filters/FilterTypes.ts:134](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L134)

***

### includeNull?

> `optional` **includeNull?**: `boolean`

Defined in: [filters/FilterTypes.ts:137](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L137)

When true, NULL rows are included (generates `col NOT IN (...) OR col IS NULL`).

***

### type

> **type**: `"not-set"`

Defined in: [filters/FilterTypes.ts:133](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L133)

***

### values

> **values**: `unknown`[]

Defined in: [filters/FilterTypes.ts:135](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L135)

***

### valueType?

> `optional` **valueType?**: `"text"`

Defined in: [filters/FilterTypes.ts:154](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L154)

`'text'` compares the column's DuckDB text with the values, taken as
text: `CAST("col" AS VARCHAR) NOT IN (…)`. The `IS NULL` that
[includeNull](#includenull) adds still tests the column itself. See
[PointFilter.valueType](PointFilter.md#valuetype).

#### Example

```ts
// Every row but the empty lists, NULL rows included
table.actions.addFilter({
  type: 'not-set',
  column: 'tags',
  values: ['[]'],
  includeNull: true,
  valueType: 'text',
});
```
