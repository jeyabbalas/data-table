[**@jeyabbalas/data-table**](../../README.md)

***

[@jeyabbalas/data-table](../../README.md) / [advanced](../README.md) / NestedSummaryData

# Interface: NestedSummaryData

Defined in: [visualizations/nested/NestedSummaryData.ts:31](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/nested/NestedSummaryData.ts#L31)

The counts a nested column's summary chart draws: rows and non-NULL
values, over the whole relation and over the rows passing the filters.

## Example

```ts
const data: NestedSummaryData = {
  total: 1000,
  nonNullCount: 990,
  filtered: { total: 120, nonNullCount: 118 },
};
```

## Properties

### filtered

> **filtered**: \{ `nonNullCount`: `number`; `total`: `number`; \} \| `null`

Defined in: [visualizations/nested/NestedSummaryData.ts:40](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/nested/NestedSummaryData.ts#L40)

Rows passing the filters, and of them those whose value is not NULL.
`null` when no filter is active.

***

### nonNullCount

> **nonNullCount**: `number`

Defined in: [visualizations/nested/NestedSummaryData.ts:35](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/nested/NestedSummaryData.ts#L35)

Of them, rows whose value is not NULL.

***

### total

> **total**: `number`

Defined in: [visualizations/nested/NestedSummaryData.ts:33](https://github.com/jeyabbalas/data-table/blob/d0cefbee37c166292cb318c33adab5cfb568ab70/src/visualizations/nested/NestedSummaryData.ts#L33)

Rows in the relation, filters aside.
