[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [index](../README.md) / RangeFilter

# Interface: RangeFilter

Defined in: [filters/FilterTypes.ts:19](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L19)

Range (`min` ≤ x ≤ `max` by default) filter on a numeric, date, time or
interval column. Bounds may be widened to strict comparisons via `maxInclusive` /
`minExclusive`. Constructed by histogram brushing or explicit
`actions.addFilter({ type: 'range', … })` calls.

On an integer or DECIMAL column, give a bound with more digits than a
JavaScript number holds as text: see [PointFilter.value](PointFilter.md#value).

## Properties

### column

> **column**: `string`

Defined in: [filters/FilterTypes.ts:21](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L21)

***

### max

> **max**: `string` \| `number` \| `Date`

Defined in: [filters/FilterTypes.ts:23](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L23)

***

### maxInclusive?

> `optional` **maxInclusive?**: `boolean`

Defined in: [filters/FilterTypes.ts:25](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L25)

When true, upper bound uses <= instead of <. For the last histogram bin, and bins of whole numbers.

***

### min

> **min**: `string` \| `number` \| `Date`

Defined in: [filters/FilterTypes.ts:22](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L22)

***

### minExclusive?

> `optional` **minExclusive?**: `boolean`

Defined in: [filters/FilterTypes.ts:27](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L27)

When true, lower bound uses > instead of >=. Used for strict greater-than filters.

***

### type

> **type**: `"range"`

Defined in: [filters/FilterTypes.ts:20](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L20)

***

### valueType?

> `optional` **valueType?**: `"time"` \| `"interval"`

Defined in: [filters/FilterTypes.ts:54](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/filters/FilterTypes.ts#L54)

How the bounds are compared. Left out, they are compared with the
column's value: `"col" >= '…'`.

`'interval'` writes them as INTERVAL literals: `"col" >= INTERVAL '1 day'`.

`'time'` compares the column's time of day, `CAST("col" AS TIME)`, with
the bounds as text (`'01:30:00'`). This is how a TIME WITH TIME ZONE
column is compared by its time as written, `01:30:00+05:30` as 01:30, the
way its chart places it. Compared as TIME WITH TIME ZONE, a bound takes
the offset of DuckDB's session time zone and rows compare by instant, so
a range can miss rows whose time of day lies inside it. The chart's brush
and the filter panel set it on TIME WITH TIME ZONE columns. Do not set it
on a TIME_NS column: the cast rounds to microseconds, so
`23:59:59.9999999` becomes `24:00:00`.

#### Example

```ts
// A TIME WITH TIME ZONE column, from 01:30 up to 06:00 as written
table.actions.addFilter({
  type: 'range',
  column: 'pickup_time',
  min: '01:30:00',
  max: '06:00:00',
  valueType: 'time',
});
```
