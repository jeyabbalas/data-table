[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / PointFilter

# Interface: PointFilter

Defined in: [filters/FilterTypes.ts:61](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L61)

Equality filter (`column = value`). NULL is allowed as a literal value;
it generates `column IS NULL`.

## Properties

### column

> **column**: `string`

Defined in: [filters/FilterTypes.ts:63](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L63)

***

### type

> **type**: `"point"`

Defined in: [filters/FilterTypes.ts:62](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L62)

***

### value

> **value**: `string` \| `number` \| `boolean` \| `Date` \| `null`

Defined in: [filters/FilterTypes.ts:71](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L71)

The value to match. A JavaScript number keeps 15 to 17 significant
digits, so give a longer one on a BIGINT, HUGEINT or DECIMAL column as
text, as the filter panel does: DuckDB reads `'1790000000000000350'` as
the column's type, every digit. A number the column cannot hold must stay
a number, since as text it fails every query with a Conversion Error.

***

### valueType?

> `optional` **valueType?**: `"text"`

Defined in: [filters/FilterTypes.ts:99](https://github.com/jeyabbalas/data-table/blob/44bf706e0d82e55f8f89bb702adb212ac6cf2cfc/src/filters/FilterTypes.ts#L99)

What the value is compared with. Left out, it is the column's value:
`"col" = 'x'`, where DuckDB reads the literal as the column's type.

`'text'` compares the column's DuckDB text instead,
`CAST("col" AS VARCHAR) = 'x'`, and takes the value as text (a number or
boolean by its `String()` form, a `Date` by its ISO string). This is how a
nested column (LIST, ARRAY, STRUCT, MAP, UNION, VARIANT) is matched
exactly: its text is what the grid shows, so the cell `[red, green]`
matches the value `'[red, green]'`. Compared as a value, the text would
be read as a list, struct or map, which fails with a Conversion Error on
text that does not read as one; a UNION would read it as one member only
(`0` finds the text `'0'` but not the integer `0`, though both show `0`);
and a VARIANT fails on any value of another type. The filter panel's
"exact" mode sets it on nested columns.

A `null` value still filters `"col" IS NULL`.

#### Example

```ts
// A VARCHAR[] column whose cell reads [red, green]
table.actions.addFilter({
  type: 'point',
  column: 'tags',
  value: '[red, green]',
  valueType: 'text',
});
```
